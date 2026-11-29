/**
 * evidence.ts — rotas de evidência (fotos) — api-contract §8.
 *
 * POST /api/evidence/sign-upload  — RURAL_USER · presigned PUT (S3 via interface stub).
 * POST /api/evidence/confirm      — RURAL_USER · SHA-256 real/magic bytes/headObject/phash (S6) + QUEUED→DONE.
 * GET  /api/evidence/:id          — dono (RURAL_USER) ou assignment (SOMPO_REVIEWER).
 * GET  /api/evidence/:id/signed-url — idem, URL assinada (60s–10min).
 *
 * Fotos NUNCA em JSON — só presigned PUT / signed URL (LGPD, schema-sql §1.7).
 *
 * Oracle First (S9 / ADR-0005): FR_IDEMPOTENCY_KEYS + FR_EVIDENCE_ASSETS.
 */

import { Router } from 'express'
import { getAuth } from '@clerk/express'
import { z } from 'zod'

import { authed, paramString, type AsyncHandler, type CtxRequest } from '../lib/http'
import { parseBody } from '../lib/validation'
import { confirmUploadSchema, signUploadSchema, uuidSchema } from '../lib/validation'
import { uuidv7 } from '../lib/uuid'
import { getStorageClient, extFromContentType } from '../lib/s3'
import { sha256Hex, matchesImageMagicBytes } from '../lib/image-integrity'
import { computePhash } from '../lib/phash'
import { getEvidenceQueue } from '../jobs/evidenceQueue'
import { hashKey, hashBody, getIdempotencyKey } from '../lib/idempotency-shared'
import { ApiErrors } from '../types/errors'
import { rateLimit } from '../lib/rateLimit'
import { serializeEvidence } from '../lib/serialize'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'

export const evidenceRouter = Router()

const ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/webp', 'image/png', 'image/heic']

/** Batch de ids (signed-urls): 1..50. `.strict()` mantém chave desconhecida → 400. */
const batchSignedUrlsSchema = z.strictObject({
  ids: z.array(uuidSchema).min(1).max(50),
})

function s3KeyFor(evidenceId: string, contentType: string): string {
  return `evidence/${evidenceId}.${extFromContentType(contentType)}`
}

/** Clerk user id com fallback seguro (rate limit roda antes do requireRole). */
function safeClerkUserId(req: import('express').Request): string {
  try {
    return getAuth(req).userId ?? 'anon'
  } catch {
    return 'anon'
  }
}

// ---------------------------------------------------------------------------
// POST /api/evidence/sign-upload
// ---------------------------------------------------------------------------

evidenceRouter.post(
  '/sign-upload',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 30, key: (req) => safeClerkUserId(req) }),
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(signUploadSchema, req.body, req.requestId)
    const auth = getAuth(req)
    const storage = getStorageClient()
    const idemKey = getIdempotencyKey(req)

    // Oracle First (ADR-0005/S9): FR_IDEMPOTENCY_KEYS + FR_EVIDENCE_ASSETS.
    const reader = new OracleAppReader()

    // Replay por Idempotency-Key: retry com a MESMA chave → mesmo uploadId (novo presigned).
    if (idemKey) {
      const existing = await reader.getIdempotencyRecord(hashKey(idemKey), 'evidence.sign-upload')
      if (existing && existing.status === 'COMPLETED') {
        if (existing.requestHash !== hashBody(body)) {
          throw ApiErrors.idempotencyConflict('Mesma Idempotency-Key com corpo diferente', [{ field: 'Idempotency-Key', issue: 'corpo diverge do primeiro sign-upload' }], { requestId: req.requestId })
        }
        const meta = existing.responseBody as { uploadId: string; s3Key: string; contentType: string }
        const presigned = await storage.createPresignedPut({ key: meta.s3Key, contentType: meta.contentType, sizeBytes: body.sizeBytes })
        res.status(200).json({
          uploadId: meta.uploadId,
          s3Key: meta.s3Key,
          presignedUrl: presigned.url,
          expiresInSeconds: presigned.expiresInSeconds,
          headers: presigned.headers,
        })
        return
      }
    }

    const uploadId = uuidv7()
    const evidenceId = uploadId
    const s3Key = s3KeyFor(evidenceId, body.contentType)

    const presigned = await storage.createPresignedPut({ key: s3Key, contentType: body.contentType, sizeBytes: body.sizeBytes })

    // Registra o upload pendente (persistente; confirm lê por uploadId).
    const record = {
      keyHash: hashKey(uploadId),
      resourceType: 'evidence.sign-upload',
      resourceId: evidenceId,
      requestHash: hashBody(body),
      status: 'COMPLETED',
      responseStatus: 201,
      responseBody: {
        uploadId,
        evidenceId,
        s3Key,
        slot: body.slot,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        inspectionId: body.inspectionId ?? null,
        ownerClerkId: auth.userId,
      },
    }
    const store = new OracleAppStore()
    await store.withTransaction(async (tx) => {
      await store.recordIdempotencyKey(tx, record)
      // Linha espelho por Idempotency-Key (replay) — mesma chave → mesmo uploadId.
      if (idemKey) {
        await store.recordIdempotencyKey(tx, { ...record, keyHash: hashKey(idemKey), responseStatus: 200 })
      }
    })

    res.status(201).json({
      uploadId,
      s3Key,
      presignedUrl: presigned.url,
      expiresInSeconds: presigned.expiresInSeconds,
      headers: presigned.headers,
    })
  }),
)

// ---------------------------------------------------------------------------
// POST /api/evidence/confirm
// ---------------------------------------------------------------------------

evidenceRouter.post(
  '/confirm',
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(confirmUploadSchema, req.body, req.requestId)
    const auth = getAuth(req)

    // Oracle First (ADR-0005/S9): FR_IDEMPOTENCY_KEYS + FR_EVIDENCE_ASSETS.
    const reader = new OracleAppReader()

    // Registro do sign-upload (contentType/size/slot).
    const upload = await reader.getIdempotencyRecord(hashKey(body.uploadId), 'evidence.sign-upload')
    const meta = upload?.responseBody as
      | { uploadId: string; evidenceId: string; slot: string; contentType: string; sizeBytes: number; inspectionId: string | null; ownerClerkId: string }
      | undefined

    if (!meta) {
      throw ApiErrors.notFound('Upload não registrado (sign-upload não encontrado ou servidor reiniciou)', { requestId: req.requestId })
    }
    if (meta.ownerClerkId !== auth.userId) {
      throw ApiErrors.scopeForbidden('Upload não pertence ao usuário autenticado', { requestId: req.requestId })
    }
    if (meta.sizeBytes !== body.sizeBytes) {
      throw ApiErrors.validation('sizeBytes diverge do registrado no sign-upload', [
        { field: 'sizeBytes', issue: `esperado ${meta.sizeBytes}` },
      ], { requestId: req.requestId })
    }
    if (!ALLOWED_CONTENT_TYPES.includes(meta.contentType)) {
      throw ApiErrors.validation('Tipo de conteúdo fora da allowlist', [{ field: 'contentType', issue: meta.contentType }], { requestId: req.requestId })
    }

    // Idempotência: re-confirm com o MESMO uploadId → replay (no-op 200).
    const existing = await reader.getEvidenceByUploadId(body.uploadId)
    if (existing) {
      if (existing.sha256 !== body.sha256 || existing.slot !== body.slot) {
        throw ApiErrors.stateConflict('uploadId já confirmado com conteúdo diferente', [
          { field: 'uploadId', issue: 'sha256/slot divergem da confirmação anterior' },
        ], { requestId: req.requestId })
      }
      // S6: se o worker assíncrono ainda não concluiu (ou falhou), um replay do confirm
      // re-enfileira a evidência em vez de deixá-la presa em QUEUED para sempre.
      const replayQueue = getEvidenceQueue()
      if (replayQueue.enabled && existing.status !== 'DONE') {
        replayQueue.enqueue({ id: existing.id })
      }
      res.status(200).json(serializeEvidence(existing as never))
      return
    }

    // S6: o guardião de fatos NUNCA confia no que o cliente declara. Lê os BYTES
    // reais do storage e recomputa SHA-256, valida magic bytes e confere o tamanho
    // real do objeto. O phash é PERCEPTUAL e calculado dos mesmos bytes (S5b).
    //
    // Sem os bytes no ponto de confirmação não há como provar que a imagem é
    // autêntica — a confirmação falha explicitamente em vez de gravar um hash falso.
    // O storage local de dev (`LocalDevStorageClient`) já tem os bytes no momento do
    // confirm; `readBytes` é o mesmo caminho da rota pública do dossiê.
    const storage = getStorageClient()
    const key = s3KeyFor(meta.evidenceId, meta.contentType)
    const object = await storage.readBytes({ key })
    if (!object || object.bytes.length === 0) {
      throw ApiErrors.internal('Bytes da evidência indisponíveis no confirm — phash perceptual não pode ser calculado', {
        requestId: req.requestId,
      })
    }

    // SHA-256 recomputado dos bytes reais (o body.sha256 é apenas declarado).
    const actualSha256 = sha256Hex(object.bytes)
    if (actualSha256 !== body.sha256) {
      throw ApiErrors.validation('sha256 diverge dos bytes armazenados', [
        { field: 'sha256', issue: `esperado ${actualSha256}` },
      ], { requestId: req.requestId })
    }

    // Magic bytes de acordo com o content-type registrado no sign-upload.
    if (!matchesImageMagicBytes(object.bytes, meta.contentType)) {
      throw ApiErrors.validation('Magic bytes do arquivo não correspondem ao contentType', [
        { field: 'contentType', issue: `assinatura inválida para ${meta.contentType}` },
      ], { requestId: req.requestId })
    }

    // Tamanho real do objeto no storage (headObject). `sizeBytes` 0 = mock sem
    // metadados (compatibilidade com `MockStorageClient` nos testes).
    const head = await storage.headObject({ key })
    if (head && head.sizeBytes > 0 && head.sizeBytes !== body.sizeBytes) {
      throw ApiErrors.validation('sizeBytes diverge do objeto no storage', [
        { field: 'sizeBytes', issue: `storage ${head.sizeBytes}` },
      ], { requestId: req.requestId })
    }

    const phash = await computePhash(object.bytes)
    if (!phash) {
      throw ApiErrors.internal('Não foi possível decodificar a imagem para calcular o phash perceptual (formato fora do decoder puro-JS)', {
        requestId: req.requestId,
      })
    }

    // Worker in-process (S6): com `EVIDENCE_WORKER_ENABLED`, a análise roda fora do
    // request (QUEUED e a fila marca DONE). Desligado, mantém o caminho síncrono
    // QUEUED→DONE da demo/testes.
    const evidenceQueue = getEvidenceQueue()
    const store = new OracleAppStore()
    const analyzedAt = new Date()
    await store.withTransaction(async (tx) => {
      await store.insertEvidenceAsset(tx, {
        id: meta.evidenceId,
        inspectionId: body.inspectionId ?? meta.inspectionId ?? null,
        uploadId: body.uploadId,
        slot: body.slot,
        contentType: meta.contentType,
        sizeBytes: body.sizeBytes,
        sha256: actualSha256,
        phash,
        exifDeclared: body.sidecar,
        declaredQuality: 'GOOD',
        status: 'QUEUED',
      })
      if (!evidenceQueue.enabled) {
        await store.markEvidenceDone(tx, { id: meta.evidenceId, analyzedAt })
      }
    })
    if (evidenceQueue.enabled) {
      evidenceQueue.enqueue({ id: meta.evidenceId })
    }

    const persisted = await reader.getEvidence(meta.evidenceId)
    if (!persisted) throw ApiErrors.internal('Falha ao carregar evidência confirmada', { requestId: req.requestId })
    res.status(200).json(serializeEvidence(persisted as never))
  }),
)

// ---------------------------------------------------------------------------
// POST /api/evidence/signed-urls — URLs assinadas em lote (1..50)
// ---------------------------------------------------------------------------

/**
 * Batch de signed URLs (N → 1 no HTTP; assinatura continua por objeto). A checagem de
 * escopo é a MESMA do endpoint singular (dono ou assignment do revisor); ids negados,
 * inexistentes ou fora do escopo são omitidos silenciosamente. Carrega as evidências e
 * as fazendas das vistorias do revisor em lote (2 queries), depois assina cada objeto.
 */
export const signedUrlsBatchHandler: AsyncHandler = async (req, res) => {
  const body = parseBody(batchSignedUrlsSchema, req.body, req.requestId)
  const allowed = await resolveEvidenceAccessBatch(req, body.ids)

  const storage = getStorageClient()
  const urls: Record<string, string> = {}
  await Promise.all(
    allowed.map(async (ev) => {
      const key = `evidence/${ev.id}.${extFromContentType(ev.contentType)}`
      const signed = await storage.getSignedUrl({ key, expiresInSeconds: 600 })
      urls[ev.id] = signed.url
    }),
  )

  res.status(200).json({ urls })
}

evidenceRouter.post(
  '/signed-urls',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER'], signedUrlsBatchHandler),
)

// ---------------------------------------------------------------------------
// Acesso a evidência (dono ou assignment)
// ---------------------------------------------------------------------------

async function resolveEvidenceAccess(req: CtxRequest, evidenceId: string) {
  const reader = new OracleAppReader()
  const ev = await reader.getEvidence(evidenceId)
  if (!ev) throw ApiErrors.notFound('Evidência não encontrada', { requestId: req.requestId })
  const sidecar = (ev.exifDeclared ?? {}) as { userId?: string }
  const auth = getAuth(req)
  if (sidecar.userId != null && sidecar.userId === auth.userId) return ev
  if (req.ctx.role === 'SOMPO_REVIEWER' && ev.inspectionId != null) {
    const farmId = await reader.getInspectionFarmId(ev.inspectionId)
    if (farmId && req.ctx.farmIds.includes(farmId)) return ev
  }
  throw ApiErrors.scopeForbidden('Sem acesso a esta evidência', { requestId: req.requestId })
}

/**
 * Versão em lote de `resolveEvidenceAccess`: carrega as evidências pedidas e as fazendas
 * das vistorias (só as que precisam da checagem de revisor) em queries IN. Devolve as
 * evidências acessíveis preservando a ordem dos ids e omitindo negadas/inexistentes.
 */
async function resolveEvidenceAccessBatch(req: CtxRequest, evidenceIds: string[]) {
  const reader = new OracleAppReader()
  const rows = await reader.loadEvidenceBatch(evidenceIds)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const auth = getAuth(req)

  const allowed = new Set<string>()
  const reviewInspectionIds = new Set<string>()
  for (const id of evidenceIds) {
    const ev = byId.get(id)
    if (!ev) continue
    const sidecar = (ev.exifDeclared ?? {}) as { userId?: string }
    if (sidecar.userId != null && sidecar.userId === auth.userId) {
      allowed.add(id)
      continue
    }
    if (req.ctx.role === 'SOMPO_REVIEWER' && ev.inspectionId != null) reviewInspectionIds.add(ev.inspectionId)
  }

  if (reviewInspectionIds.size > 0) {
    const farmByInspection = await reader.getInspectionFarmIds([...reviewInspectionIds])
    for (const id of evidenceIds) {
      if (allowed.has(id)) continue
      const ev = byId.get(id)
      const farmId = ev?.inspectionId != null ? farmByInspection.get(ev.inspectionId) : undefined
      if (farmId != null && req.ctx.farmIds.includes(farmId)) allowed.add(id)
    }
  }

  return evidenceIds.filter((id) => allowed.has(id)).map((id) => byId.get(id)!)
}

evidenceRouter.get(
  '/:id',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const ev = await resolveEvidenceAccess(req, paramString(req, 'id'))
    res.status(200).json(serializeEvidence(ev as never))
  }),
)

evidenceRouter.get(
  '/:id/signed-url',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const ev = await resolveEvidenceAccess(req, paramString(req, 'id'))
    const key = `evidence/${ev.id}.${extFromContentType(ev.contentType)}`
    const storage = getStorageClient()
    const signed = await storage.getSignedUrl({ key, expiresInSeconds: 600 })
    res.status(200).json(signed)
  }),
)
