/**
 * sync.ts — motor de sincronização do outbox (spec UX §1.2 e §11).
 *
 * Ordem por vistoria:
 *   SIGN_UPLOAD → UPLOAD_PUT → CONFIRM → SUBMIT_INSPECTION
 *
 * Regras:
 * - **Progresso visível**: o status local da evidência (CAPTURED→SIGNED→UPLOADED→CONFIRMED)
 *   e o status do job (PENDING→SYNCING→NEEDS_ATTENTION→DONE→FAILED) nunca são escondidos.
 * - **Retry**: backoff automático (1s, 5s, 30s, 2min, 10min) + retry manual via `retryJob`.
 * - **Idempotência**: `signKey` (Idempotency-Key de sign-upload), `uploadId` (confirm) e
 *   `clientRequestId` (submit) são reusados em retries — o backend responde replay 200.
 * - **Dependência forte**: SUBMIT_INSPECTION só POSTa quando os 3 slots estão `CONFIRMED`
 *   com `serverStatus === 'DONE'` (espelha a regra `EVIDENCE_NOT_READY` 422 do backend).
 *
 * O frontend é consumidor fiel: envia SOMENTE evidência bruta. Nenhum campo de
 * julgamento de IA (riskScore/classification/axis/divergence/aiConfidence/…) sai daqui.
 */

import type {
  ConfirmUploadRequest,
  CreateInspectionRequest,
  EvidenceAsset,
  EvidenceSlot,
  Inspection,
  SignUploadRequest,
} from '../api'
import { apiClient, isApiError } from '../api'
import {
  APP_ID,
  enqueueJob,
  getDraft,
  getEvidence,
  getJob,
  getOrCreateDeviceId,
  listDrafts,
  listEvidenceByDraft,
  listJobs,
  listJobsByClientRequestId,
  saveDraft,
  saveEvidence,
  updateJob,
  type OutboxJob,
  type OutboxJobType,
} from './queue'
import { uuidv7 } from './uuidv7'

// ---------------------------------------------------------------------------
// Conectividade (sonda + assinantes)
// ---------------------------------------------------------------------------

/** Origin do backend — espelha `api.ts` (VITE_API_BASE_URL). */
const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000'

type NetworkListener = (online: boolean) => void
const networkListeners = new Set<NetworkListener>()

/** Assina mudanças de conectividade inferidas pelas chamadas reais. */
export function subscribeNetwork(listener: NetworkListener): () => void {
  networkListeners.add(listener)
  return () => {
    networkListeners.delete(listener)
  }
}

function notifyNetwork(online: boolean): void {
  for (const listener of networkListeners) listener(online)
}

/** Sonda ativa: `GET /api/health` com timeout curto. */
export async function probeHealth(timeoutMs = 4000): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const res = await fetch(`${API_BASE_URL}/api/health`, { signal: controller.signal })
    clearTimeout(timer)
    const ok = res.ok
    notifyNetwork(ok)
    return ok
  } catch {
    notifyNetwork(false)
    return false
  }
}

// ---------------------------------------------------------------------------
// Retry / backoff
// ---------------------------------------------------------------------------

const BACKOFFS = [1000, 5000, 30000, 120000, 600000] // 1s, 5s, 30s, 2min, 10min
const MAX_AUTO_RETRIES = BACKOFFS.length

class RetryableError extends Error {}

function backoffFor(retries: number): number {
  return BACKOFFS[Math.min(retries, BACKOFFS.length - 1)]
}

// ---------------------------------------------------------------------------
// Criação de jobs
// ---------------------------------------------------------------------------

function newJob(clientRequestId: string, type: OutboxJobType, slot?: EvidenceSlot): OutboxJob {
  const now = new Date().toISOString()
  return { id: uuidv7(), type, clientRequestId, slot, status: 'PENDING', retries: 0, createdAt: now, updatedAt: now }
}

async function ensureJob(clientRequestId: string, slot: EvidenceSlot, type: OutboxJobType): Promise<void> {
  const existing = await listJobsByClientRequestId(clientRequestId)
  if (existing.some((j) => j.type === type && j.slot === slot && j.status !== 'FAILED')) return
  await enqueueJob(newJob(clientRequestId, type, slot))
}

/** Garante o job SIGN_UPLOAD de um slot (usado após capturar a foto). */
export async function enqueueSignUpload(clientRequestId: string, slot: EvidenceSlot): Promise<void> {
  await ensureJob(clientRequestId, slot, 'SIGN_UPLOAD')
}

/** Enfileira SUBMIT_INSPECTION quando o rascunho foi concluído e as 3 evidências confirmaram. */
export async function maybeEnqueueSubmit(clientRequestId: string): Promise<void> {
  const draft = await getDraft(clientRequestId)
  if (!draft || draft.syncState !== 'COMPLETED') return

  const evidence = await listEvidenceByDraft(clientRequestId)
  const confirmedSlots = evidence
    .filter((e) => e.localStatus === 'CONFIRMED' && e.evidenceId != null)
    .map((e) => e.slot)
  const required: EvidenceSlot[] = ['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE']
  const allConfirmed = required.every((s) => confirmedSlots.includes(s))
  if (!allConfirmed) return

  const existing = await listJobsByClientRequestId(clientRequestId)
  if (existing.some((j) => j.type === 'SUBMIT_INSPECTION')) return
  await enqueueJob(newJob(clientRequestId, 'SUBMIT_INSPECTION'))
}

// ---------------------------------------------------------------------------
// Processadores por tipo de job
// ---------------------------------------------------------------------------

async function processSignUpload(job: OutboxJob): Promise<void> {
  const slot = job.slot
  if (!slot) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'slot ausente no job' })
    return
  }
  const evidence = await getEvidence(`${job.clientRequestId}:${slot}`)
  if (!evidence || !evidence.photo) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'evidência sem foto' })
    return
  }
  // Idempotente: já assinado → replay no-op.
  if (evidence.uploadId) {
    await updateJob(job.id, { status: 'DONE' })
    return
  }

  const body: SignUploadRequest = {
    slot,
    contentType: evidence.photo.contentType,
    sizeBytes: evidence.photo.sizeBytes,
    inspectionId: null,
  }
  const res = await apiClient.evidence.signUpload(body, { idempotencyKey: evidence.signKey })
  await saveEvidence({
    ...evidence,
    uploadId: res.uploadId,
    s3Key: res.s3Key,
    presignedUrl: res.presignedUrl,
    presignedExpiresAt: new Date(Date.now() + res.expiresInSeconds * 1000).toISOString(),
    localStatus: 'SIGNED',
  })
  await updateJob(job.id, { status: 'DONE' })
  await ensureJob(job.clientRequestId, slot, 'UPLOAD_PUT')
}

async function processUploadPut(job: OutboxJob): Promise<void> {
  const slot = job.slot
  if (!slot) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'slot ausente no job' })
    return
  }
  const evidence = await getEvidence(`${job.clientRequestId}:${slot}`)
  if (!evidence || !evidence.photo) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'evidência sem foto' })
    return
  }
  const photo = evidence.photo
  if (evidence.localStatus === 'UPLOADED' || evidence.localStatus === 'CONFIRMED') {
    await updateJob(job.id, { status: 'DONE' })
    return
  }

  // Se ainda não assinado ou a URL expirou (~5min) → re-assina com a MESMA signKey
  // (o servidor devolve o mesmo uploadId + presigned novo — evidence.ts §8.1).
  let current = evidence
  if (!current.presignedUrl || (current.presignedExpiresAt != null && new Date(current.presignedExpiresAt).getTime() <= Date.now())) {
    const signRes = await apiClient.evidence.signUpload(
      { slot, contentType: photo.contentType, sizeBytes: photo.sizeBytes, inspectionId: null },
      { idempotencyKey: current.signKey },
    )
    current = {
      ...current,
      uploadId: signRes.uploadId,
      s3Key: signRes.s3Key,
      presignedUrl: signRes.presignedUrl,
      presignedExpiresAt: new Date(Date.now() + signRes.expiresInSeconds * 1000).toISOString(),
      localStatus: 'SIGNED',
    }
    await saveEvidence(current)
  }

  if (!current.presignedUrl) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'sem presignedUrl' })
    return
  }

  // PUT direto no S3 (sem auth Bearer — a assinatura está na URL). Nunca em JSON.
  let res: Response
  try {
    res = await fetch(current.presignedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': photo.contentType },
      body: photo.blob,
    })
  } catch {
    throw new RetryableError('Falha de rede no upload direto (PUT S3)')
  }
  if (!res.ok) {
    if (res.status === 429 || res.status >= 500) throw new RetryableError(`PUT S3 HTTP ${res.status}`)
    await updateJob(job.id, { status: 'FAILED', lastError: `PUT S3 HTTP ${res.status}` })
    return
  }

  await saveEvidence({ ...current, localStatus: 'UPLOADED' })
  await updateJob(job.id, { status: 'DONE' })
  await ensureJob(job.clientRequestId, slot, 'CONFIRM')
}

async function processConfirm(job: OutboxJob): Promise<void> {
  const slot = job.slot
  if (!slot) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'slot ausente no job' })
    return
  }
  const evidence = await getEvidence(`${job.clientRequestId}:${slot}`)
  if (!evidence || !evidence.photo) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'evidência sem foto' })
    return
  }
  if (evidence.localStatus === 'CONFIRMED') {
    await updateJob(job.id, { status: 'DONE' })
    return
  }

  // Ainda não assinado → depende do SIGN_UPLOAD (backoff curto evita loop apertado).
  if (!evidence.uploadId) {
    await ensureJob(job.clientRequestId, slot, 'SIGN_UPLOAD')
    await updateJob(job.id, {
      status: 'PENDING',
      lastError: 'aguardando sign-upload',
      retries: 0,
      nextAttemptAt: new Date(Date.now() + 5000).toISOString(),
    })
    return
  }

  const draft = await getDraft(job.clientRequestId)
  if (!draft) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'rascunho inexistente' })
    return
  }
  const deviceId = await getOrCreateDeviceId()

  const body: ConfirmUploadRequest = {
    uploadId: evidence.uploadId,
    inspectionId: null,
    slot,
    sha256: evidence.photo.sha256,
    sizeBytes: evidence.photo.sizeBytes,
    sidecar: {
      appId: APP_ID,
      userId: draft.userId,
      deviceId,
      gps: draft.gps ?? { lat: 0, lng: 0, accuracyM: 0 },
      timestamp: evidence.photo.capturedAt,
      serial: draft.equipment?.serialNumber ?? '',
    },
  }

  let res: EvidenceAsset
  try {
    res = await apiClient.evidence.confirm(body)
  } catch (err) {
    // upload não registrado no servidor (ex.: perda do registro) → re-assina do zero.
    if (isApiError(err) && err.status === 404) {
      await saveEvidence({
        ...evidence,
        uploadId: undefined,
        s3Key: undefined,
        presignedUrl: undefined,
        presignedExpiresAt: undefined,
        localStatus: 'CAPTURED',
      })
      await ensureJob(job.clientRequestId, slot, 'SIGN_UPLOAD')
      await updateJob(job.id, { status: 'PENDING', lastError: 're-assinando (upload não registrado)', retries: 0 })
      return
    }
    throw err
  }

  await saveEvidence({
    ...evidence,
    evidenceId: res.id,
    serverStatus: res.status,
    localStatus: 'CONFIRMED',
  })
  await updateJob(job.id, { status: 'DONE' })
  await maybeEnqueueSubmit(job.clientRequestId)
}

async function processSubmit(job: OutboxJob): Promise<void> {
  const draft = await getDraft(job.clientRequestId)
  if (!draft) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'rascunho inexistente' })
    return
  }
  // Replay: o servidor já aceitou → no-op 200 local.
  if (draft.syncState === 'SYNCED') {
    await updateJob(job.id, { status: 'DONE' })
    return
  }
  if (!draft.occurredAt) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'occurredAt ausente' })
    return
  }
  if (!draft.equipment?.currentFarmId) {
    await updateJob(job.id, { status: 'FAILED', lastError: 'farm ausente' })
    return
  }

  // Dependência forte: só POSTa quando os 3 slots estão DONE no servidor.
  const evidence = await listEvidenceByDraft(job.clientRequestId)
  const bySlot = new Map(evidence.map((e) => [e.slot, e]))
  const required: EvidenceSlot[] = ['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE']
  const evidenceAssetIds: string[] = []
  for (const slot of required) {
    const ev = bySlot.get(slot)
    if (!ev || !ev.evidenceId || ev.serverStatus !== 'DONE') {
      await updateJob(job.id, {
        status: 'PENDING',
        lastError: 'evidência ainda não DONE no servidor',
        nextAttemptAt: new Date(Date.now() + 5000).toISOString(),
        retries: 0,
      })
      return
    }
    evidenceAssetIds.push(ev.evidenceId)
  }

  const checklist = Object.entries(draft.checklist)
    .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
    .map(([itemCode, passed]) => ({ itemCode, passed }))

  const payload: CreateInspectionRequest = {
    clientRequestId: draft.clientRequestId,
    equipmentId: draft.equipment.id,
    farmId: draft.equipment.currentFarmId,
    operationMode: draft.operationMode,
    occurredAt: draft.occurredAt,
    gps: draft.gps ?? { lat: 0, lng: 0, accuracyM: 0 },
    checklist,
    evidenceAssetIds,
  }

  let res: Inspection
  try {
    res = await apiClient.inspections.create(payload)
  } catch (err) {
    // Evidência não pronta → aguarda (a fila de evidência ainda está sincronizando).
    if (isApiError(err) && err.code === 'EVIDENCE_NOT_READY') {
      await updateJob(job.id, {
        status: 'PENDING',
        lastError: 'evidência não pronta (EVIDENCE_NOT_READY)',
        nextAttemptAt: new Date(Date.now() + 10000).toISOString(),
      })
      return
    }
    throw err
  }

  await saveDraft({
    ...draft,
    syncState: 'SYNCED',
    submittedAt: res.submittedAt ?? new Date().toISOString(),
  })
  await updateJob(job.id, { status: 'DONE' })
  notifyNetwork(true)
}

// ---------------------------------------------------------------------------
// Loop de sincronização
// ---------------------------------------------------------------------------

const JOB_ORDER: Record<OutboxJobType, number> = {
  SIGN_UPLOAD: 0,
  UPLOAD_PUT: 1,
  CONFIRM: 2,
  SUBMIT_INSPECTION: 3,
}

let running = false

/**
 * Atualiza o `serverStatus` de evidências confirmadas cuja análise ainda não
 * terminou no servidor (QUEUED/ANALYZING → DONE) via polling de `GET /api/evidence/:id`
 * (spec §2.3). Sem isso, o SUBMIT_INSPECTION ficaria esperando para sempre quando o
 * worker real (BullMQ, F4) demora a marcar DONE.
 */
async function pollEvidenceStatuses(clientRequestId?: string): Promise<void> {
  const drafts = clientRequestId ? [await getDraft(clientRequestId)] : await listDrafts()
  for (const draft of drafts) {
    if (!draft) continue
    const evidence = await listEvidenceByDraft(draft.clientRequestId)
    for (const ev of evidence) {
      const terminal = ev.serverStatus === 'DONE' || ev.serverStatus === 'FAILED' || ev.serverStatus === 'NEEDS_REVIEW'
      if (ev.localStatus === 'CONFIRMED' && ev.evidenceId != null && !terminal) {
        try {
          const asset = await apiClient.evidence.get(ev.evidenceId)
          await saveEvidence({ ...ev, serverStatus: asset.status })
        } catch {
          // Transitório (offline/rate limit) — o próximo ciclo tenta de novo.
        }
      }
    }
  }
}

/**
 * Processa os jobs elegíveis do outbox (opcionalmente de uma vistoria específica).
 * Re-loopa até não haver progresso (jobs enfileirados durante o ciclo são coletados).
 */
export async function syncAll(clientRequestId?: string): Promise<void> {
  if (running) return
  running = true
  try {
    let progress = true
    while (progress) {
      progress = false
      await pollEvidenceStatuses(clientRequestId)
      const all = await listJobs()
      const scoped = (clientRequestId ? all.filter((j) => j.clientRequestId === clientRequestId) : all)
        .filter((j) => j.status !== 'DONE' && j.status !== 'FAILED')
        .filter((j) => j.status === 'PENDING' || j.status === 'NEEDS_ATTENTION' || j.status === 'SYNCING')
        .filter((j) => !j.nextAttemptAt || new Date(j.nextAttemptAt).getTime() <= Date.now())
        .sort((a, b) => (JOB_ORDER[a.type] ?? 0) - (JOB_ORDER[b.type] ?? 0))

      for (const job of scoped) {
        const before = job.status
        await updateJob(job.id, { status: 'SYNCING' })
        try {
          await processJob(job)
        } catch (err) {
          await handleJobError(job, err)
        }
        progress = progress || before !== job.status
      }
      if (scoped.length === 0) break
    }
  } finally {
    running = false
  }
}

async function processJob(job: OutboxJob): Promise<void> {
  switch (job.type) {
    case 'SIGN_UPLOAD':
      await processSignUpload(job)
      break
    case 'UPLOAD_PUT':
      await processUploadPut(job)
      break
    case 'CONFIRM':
      await processConfirm(job)
      break
    case 'SUBMIT_INSPECTION':
      await processSubmit(job)
      break
  }
}

async function handleJobError(job: OutboxJob, err: unknown): Promise<void> {
  const retries = job.retries + 1
  const message = err instanceof Error ? err.message : String(err)

  let retryable = err instanceof RetryableError
  if (isApiError(err)) {
    if (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT' || err.status === 429 || err.status >= 500) {
      retryable = true
    }
    if (err.status === 401) {
      await updateJob(job.id, { status: 'NEEDS_ATTENTION', retries, lastError: message })
      return
    }
  }

  if (retryable) {
    if (retries >= MAX_AUTO_RETRIES) {
      await updateJob(job.id, { status: 'NEEDS_ATTENTION', retries, lastError: message })
    } else {
      await updateJob(job.id, {
        status: 'PENDING',
        retries,
        lastError: message,
        nextAttemptAt: new Date(Date.now() + backoffFor(retries)).toISOString(),
      })
    }
    return
  }

  await updateJob(job.id, { status: 'FAILED', retries, lastError: message })
}

/** Retry manual de um job `NEEDS_ATTENTION`/`FAILED`. */
export async function retryJob(jobId: string): Promise<void> {
  const job = await getJob(jobId)
  if (!job) return
  await updateJob(jobId, { status: 'PENDING', retries: 0, nextAttemptAt: undefined, lastError: undefined })
  await syncAll(job.clientRequestId)
}
