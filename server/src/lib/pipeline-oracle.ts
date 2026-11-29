/**
 * pipeline-oracle.ts — pipeline de vistoria Oracle First (ADR-0005 / S1·d).
 *
 * Espelho Oracle de `pipeline.ts`: valida escopo/evidências/checklist, cria a
 * vistoria (DRAFT→SUBMITTED + checklist + vínculo de evidências), roda o motor
 * Gemini (funções puras — o Gemini decide o score, o backend é guardião),
 * persiste `FR_GEMINI_ANALYSES` + `FR_SCORE_SNAPSHOTS` (hash chain) e faz o
 * recompute do perfil (best-effort). Tudo lê/escreve `FR_*` — nenhum Postgres.
 *
 * O motor é idêntico ao Postgres; só a camada de persistência/leitura difere.
 */

import {
  analyzeInspection,
  recomputeProfile,
  getMotorProvider,
  MOTOR_VERSIONS,
} from '../motor'
import type {
  EquipmentProfileDraft,
  GuardianBinaryFact,
  LatestPendingReviewInput,
  ProfileEquipmentInput,
  ProfileHistoryFactInput,
  ProfileInspectionInput,
  ProfileWindowInput,
  RecomputeReason,
  ScoreSnapshotDraft,
  VistoriaPhoto,
  VistoriaPromptInput,
} from '../motor'
import type {
  ChecklistItemInput,
  GpsPoint,
  InspectionStatus,
  OperationMode,
  PhotoHashes,
} from '../types/contracts'
import { ApiErrors } from '../types/errors'
import { uuidv7 } from './uuid'
import { OracleAppReader } from './oracle-app-reader'
import { OracleAppStore } from './oracle-app-store'
import { getStorageClient, extFromContentType } from './s3'
import { detectPhashDuplicate } from './phash'

export interface InspectionPipelineOracleInput {
  equipmentId: string
  farmId: string
  operatorUserId: string
  clientRequestId: string
  operationMode: OperationMode
  occurredAt: Date
  gps: GpsPoint
  checklist: ChecklistItemInput[]
  evidenceAssetIds: string[]
  requestId?: string
}

export interface InspectionPipelineOracleResult {
  inspectionId: string
  status: InspectionStatus
  submittedAt: Date
  occurredAt: Date
  failureReason?: string
  guardianOk: boolean
  guardianReasons: string[]
  snapshot?: { id: string; draft: ScoreSnapshotDraft }
  profileDraft?: EquipmentProfileDraft | null
  profileComputed: boolean
}

const TERMINAL_WINDOW_STATUSES: InspectionStatus[] = [
  'APPROVED_SEAL',
  'REJECTED',
  'RE_INSPECTION_REQUESTED',
  'SUPERSEDED',
]

function buildPromptInput(p: {
  equipment: { make: string; model: string; fabricationYear: number; totalOperatingHours: number | null; serialNumber: string }
  operationMode: OperationMode
  gps: GpsPoint
  checklist: Array<{ itemCode: string; labelPt: string; passed: boolean }>
}): VistoriaPromptInput {
  return {
    make: p.equipment.make,
    model: p.equipment.model,
    fabricationYear: p.equipment.fabricationYear,
    totalOperatingHours: p.equipment.totalOperatingHours != null ? Number(p.equipment.totalOperatingHours) : null,
    serialNumber: p.equipment.serialNumber,
    operationMode: p.operationMode,
    gps: { lat: p.gps.lat, lng: p.gps.lng, accuracyM: p.gps.accuracyM },
    weather: null,
    telemetry: null,
    checklist: p.checklist.map((c) => ({ item_code: c.itemCode, label_pt: c.labelPt, passed: c.passed })),
    photos: [
      { slot: 'FRONT_VIEW', present: true },
      { slot: 'LATERAL_VIEW', present: true },
      { slot: 'SERIAL_PLATE', present: true },
    ],
  }
}

export function deriveAntiFraudFacts(params: {
  equipmentSerial: string
  declaredGps: GpsPoint
  evidence: Array<{ id?: string; phash?: string | null; exifDeclared?: unknown }>
}): GuardianBinaryFact[] {
  const facts: GuardianBinaryFact[] = []
  for (const ev of params.evidence) {
    const sidecar = (ev.exifDeclared ?? null) as { serial?: string; gps?: { lat: number; lng: number } } | null | undefined
    if (sidecar?.serial && sidecar.serial !== params.equipmentSerial) {
      facts.push({ type: 'SERIAL_MISMATCH', detail: `serial do sidecar (${sidecar.serial}) diverge do declarado (${params.equipmentSerial})` })
    }
    if (sidecar?.gps && params.declaredGps.lat != null && params.declaredGps.lng != null) {
      const dLat = Math.abs(sidecar.gps.lat - params.declaredGps.lat)
      const dLng = Math.abs(sidecar.gps.lng - params.declaredGps.lng)
      if (dLat > 0.01 || dLng > 0.01) {
        facts.push({ type: 'GPS_DIVERGENT', detail: 'GPS do sidecar diverge do declarado na submissão' })
      }
    }
  }
  // S5b: duplicata perceptual dentro do MESMO lote de evidência da vistoria.
  // Duas fotos praticamente iguais = fato binário para o guardião: revisão humana,
  // nunca recomputo de score. Comparação entre vistorias exigiria consulta nova.
  const withPhash = params.evidence.filter(
    (ev): ev is { id: string; phash: string } => typeof ev.id === 'string' && !!ev.phash,
  )
  for (const candidate of withPhash) {
    const duplicate = detectPhashDuplicate(candidate.phash, withPhash, { excludeId: candidate.id })
    if (duplicate) {
      facts.push(duplicate)
      break
    }
  }
  return facts
}

/**
 * Executa o pipeline de vistoria em Oracle. Usa o reader para validação e o store
 * para as transações; o motor (Gemini + guardião) é reutilizado sem alteração.
 */
export async function runInspectionPipelineOracle(
  input: InspectionPipelineOracleInput,
): Promise<InspectionPipelineOracleResult> {
  const requestId = input.requestId
  const reader = new OracleAppReader()
  const store = new OracleAppStore()

  // Plausibilidade de occurred_at (C4): não pode estar no futuro além de skew.
  const now = Date.now()
  if (input.occurredAt.getTime() > now + 5 * 60 * 1000) {
    throw ApiErrors.validation(
      'occurredAt está no futuro além do skew aceitável (timestamp local do device)',
      [{ field: 'occurredAt', issue: 'data/hora implausível' }],
      { requestId },
    )
  }

  const equipmentRow = await reader.getEquipment(input.equipmentId)
  if (!equipmentRow) throw ApiErrors.notFound('Equipamento não encontrado', { requestId })
  if (equipmentRow.currentFarmId !== input.farmId) {
    throw ApiErrors.scopeForbidden('Equipamento não pertence à fazenda declarada', { requestId })
  }

  const evidenceRows = await reader.loadEvidenceBatch(input.evidenceAssetIds)
  if (evidenceRows.length !== input.evidenceAssetIds.length) {
    throw ApiErrors.validation('Uma ou mais evidências não foram encontradas', [
      ...input.evidenceAssetIds
        .filter((id) => !evidenceRows.some((e) => e.id === id))
        .map((id) => ({ field: 'evidenceAssetIds', issue: `evidência ${id} inexistente` })),
    ], { requestId })
  }
  for (const ev of evidenceRows) {
    if (ev.status !== 'DONE') {
      throw ApiErrors.evidenceNotReady(`Evidência ${ev.id} não está DONE (status=${ev.status})`, { requestId })
    }
    if (ev.inspectionId != null) {
      throw ApiErrors.stateConflict(`Evidência ${ev.id} já vinculada a outra vistoria`, [{ field: 'evidenceAssetIds', issue: 'evidência já usada' }], { requestId })
    }
  }

  const slots = new Set(evidenceRows.map((e) => e.slot))
  const requiredSlots = ['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE']
  const missingSlots = requiredSlots.filter((s) => !slots.has(s))
  if (missingSlots.length > 0) {
    throw ApiErrors.evidenceNotReady(`Faltam slots obrigatórios: ${missingSlots.join(', ')}`, { requestId })
  }

  const catalog = await reader.listChecklistCatalog()
  const catalogByCode = new Map(catalog.map((c) => [c.itemCode, c]))
  for (const item of input.checklist) {
    if (!catalogByCode.has(item.itemCode)) {
      throw ApiErrors.validation(`Item de checklist desconhecido: ${item.itemCode}`, [
        { field: 'checklist', issue: `itemCode ${item.itemCode} não existe no catálogo` },
      ], { requestId })
    }
  }

  const criticalFailuresCount = input.checklist.reduce(
    (acc, item) => acc + (item.passed ? 0 : catalogByCode.get(item.itemCode)!.isCriticalFailure ? 1 : 0),
    0,
  )

  const facts = deriveAntiFraudFacts({
    equipmentSerial: equipmentRow.serialNumber,
    declaredGps: input.gps,
    evidence: evidenceRows,
  })

  const inspectionId = uuidv7()
  const photoHashes: PhotoHashes = {
    front_view: evidenceRows.find((e) => e.slot === 'FRONT_VIEW')?.sha256 ?? null,
    lateral_view: evidenceRows.find((e) => e.slot === 'LATERAL_VIEW')?.sha256 ?? null,
    serial_plate: evidenceRows.find((e) => e.slot === 'SERIAL_PLATE')?.sha256 ?? null,
  }
  const submittedAt = new Date()

  // Cria a vistoria (DRAFT→SUBMITTED + checklist + vínculo de evidências) numa tx.
  await store.withTransaction(async (tx) => {
    await store.createInspectionBase(tx, {
      inspectionId,
      equipmentId: input.equipmentId,
      farmId: input.farmId,
      operatorId: input.operatorUserId,
      clientRequestId: input.clientRequestId,
      operationMode: input.operationMode,
      occurredAt: input.occurredAt,
      gps: input.gps,
      sidecarJson: {
        appId: 'sompo-app',
        userId: requestId ?? '',
        deviceId: 'device-unknown',
        gps: { lat: input.gps.lat, lng: input.gps.lng, accuracyM: input.gps.accuracyM },
        timestamp: input.occurredAt.toISOString(),
        serial: equipmentRow.serialNumber,
      },
      contextJson: { modo: input.operationMode },
      checklist: input.checklist,
      evidenceAssetIds: input.evidenceAssetIds,
    })
  })

  // Motor (estágio 1): Gemini decide o score (formato B) + guardião.
  const promptInput = buildPromptInput({
    equipment: equipmentRow,
    operationMode: input.operationMode,
    gps: input.gps,
    checklist: input.checklist.map((item) => ({
      itemCode: item.itemCode,
      labelPt: catalogByCode.get(item.itemCode)!.labelPt,
      passed: item.passed,
    })),
  })

  const storage = getStorageClient()
  const photos: VistoriaPhoto[] = []
  for (const ev of evidenceRows) {
    const ext = extFromContentType(ev.contentType)
    const key = `evidence/${ev.id}.${ext}`
    const meta = await storage.readBytes({ key })
    photos.push({
      slot: ev.slot as VistoriaPhoto['slot'],
      uri: `s3://${key}`,
      mimeType: ev.contentType,
      ...(meta?.bytes.length ? { data: meta.bytes.toString('base64') } : {}),
    })
  }

  const prevHash = await store.withTransaction((tx) => store.getLastSnapshotPrevHash(tx, input.equipmentId))

  const result = await analyzeInspection({
    inspectionId,
    options: {
      promptInput,
      photos,
      photoHashes,
      criticalFailuresCount,
      facts,
      prevHash,
      provider: getMotorProvider(),
    },
  })

  const { guardian, snapshot } = result
  const formatB = guardian.formatB

  // Persiste análise + snapshot + status numa tx.
  const persisted = await store.withTransaction(async (tx) => {
    let geminiAnalysisId: string | undefined
    if (formatB != null) {
      const geminiId = uuidv7()
      await store.insertGeminiAnalysis(tx, {
        id: geminiId,
        inspectionId,
        attempt: 1,
        model: result.analysis.model,
        modelVersion: result.analysis.modelVersion,
        finishReason: result.analysis.finishReason,
        riskScore: formatB.riskScore,
        classification: formatB.classification,
        aiConfidence: formatB.ai_confidence,
        needsHumanReview: guardian.needs_human_review,
        recommendation: formatB.recommendation,
        axisFactors: formatB.axis,
        divergence: formatB.divergence,
        evidenceFlags: formatB.evidence_flags,
        rawResponse: formatB,
        promptHash: result.prompt.promptHash,
        promptVersion: MOTOR_VERSIONS.promptVersion,
        schemaVersion: MOTOR_VERSIONS.schemaVersion,
        rubricVersion: MOTOR_VERSIONS.rubricVersion,
        generationConfig: result.snapshot?.generationConfig ?? { temperature: 0, topP: 1, seed: 0 },
        photoHashes: result.snapshot?.photoHashes,
      })
      geminiAnalysisId = geminiId
    }

    if (guardian.ok && snapshot && geminiAnalysisId) {
      const snapshotId = uuidv7()
      await store.insertScoreSnapshot(tx, {
        id: snapshotId,
        inspectionId,
        geminiAnalysisId,
        riskScore: snapshot.riskScore,
        classification: snapshot.classification,
        axisFactors: snapshot.axisFactors,
        divergence: snapshot.divergence,
        evidenceFlags: snapshot.evidenceFlags,
        recommendation: snapshot.recommendation,
        aiConfidence: snapshot.aiConfidence,
        needsHumanReview: snapshot.needsHumanReview,
        guardianVerdicts: snapshot.guardianVerdicts,
        guardianReviewRequired: snapshot.guardianReviewRequired,
        criticalFailuresCount: snapshot.criticalFailuresCount,
        rowHash: snapshot.rowHash,
        prevHash: snapshot.prevHash,
        promptHash: snapshot.promptHash,
        promptVersion: snapshot.promptVersion,
        schemaVersion: snapshot.schemaVersion,
        rubricVersion: snapshot.rubricVersion,
        generationConfig: snapshot.generationConfig,
        photoHashes: snapshot.photoHashes,
        configHash: snapshot.configHash,
      })
      await store.updateInspectionStatus(tx, { id: inspectionId, status: 'PENDING_REVIEW', processedAt: new Date() })
      return { status: 'PENDING_REVIEW' as InspectionStatus, geminiAnalysisId, snapshotId, snapshot }
    }

    await store.updateInspectionStatus(tx, {
      id: inspectionId,
      status: 'PROCESSING_FAILED',
      processedAt: new Date(),
      failureReason: guardian.reasons.join('; ') || 'análise falhou (guardião vetou)',
    })
    return { status: 'PROCESSING_FAILED' as InspectionStatus, geminiAnalysisId, snapshot: null }
  })

  // Estágio 2: recompute do perfil (best-effort — nunca derruba o POST).
  let profileDraft: EquipmentProfileDraft | null | undefined
  let profileComputed = false
  try {
    const windowInput = await buildProfileWindowInputOracle(reader, input.equipmentId, 'SNAPSHOT_CLOSED')
    const profileResult = await recomputeProfile({ windowInput, provider: getMotorProvider() })
    if (profileResult.canCompute && profileResult.profileDraft) {
      await store.withTransaction(async (tx) => {
        await store.persistEquipmentProfile(tx, { id: uuidv7(), ...profileResult.profileDraft! })
      })
      profileDraft = profileResult.profileDraft
      profileComputed = true
    } else {
      profileComputed = profileResult.canCompute === false ? false : true
    }
  } catch (err) {
    console.error(`[pipeline-oracle] recomputeProfile falhou p/ equipamento ${input.equipmentId}`, err)
  }

  return {
    inspectionId,
    status: persisted.status,
    submittedAt,
    occurredAt: input.occurredAt,
    failureReason: persisted.status === 'PROCESSING_FAILED' ? 'análise falhou (guardião vetou)' : undefined,
    guardianOk: result.guardian.ok,
    guardianReasons: result.guardian.reasons,
    snapshot: persisted.snapshot ? { id: persisted.snapshotId!, draft: persisted.snapshot } : undefined,
    profileDraft,
    profileComputed,
  }
}

/**
 * Recompute do perfil do equipamento (best-effort) — usado pelo revisor pós-decisão.
 * Espelho Oracle de `recomputeProfileBestEffort` do pipeline Postgres: a vistoria
 * fechou (janela terminal mudou), então o perfil do ativo é recalculado.
 */
export async function recomputeProfileOracleBestEffort(equipmentId: string): Promise<void> {
  try {
    const reader = new OracleAppReader()
    const store = new OracleAppStore()
    const windowInput = await buildProfileWindowInputOracle(reader, equipmentId, 'SNAPSHOT_CLOSED')
    const result = await recomputeProfile({ windowInput, provider: getMotorProvider() })
    if (result.canCompute && result.profileDraft) {
      await store.withTransaction(async (tx) => {
        await store.persistEquipmentProfile(tx, { id: uuidv7(), ...result.profileDraft! })
      })
    }
  } catch (err) {
    console.error(`[pipeline-oracle] recomputeProfile falhou p/ equipamento ${equipmentId}`, err)
  }
}

/** Equivalente Oracle de `buildProfileWindowInput` (pipeline.ts). */
async function buildProfileWindowInputOracle(
  reader: OracleAppReader,
  equipmentId: string,
  reason: RecomputeReason,
): Promise<ProfileWindowInput> {
  const equipmentRow = await reader.getEquipment(equipmentId)
  if (!equipmentRow) throw ApiErrors.notFound('Equipamento não encontrado')

  const equipmentInput: ProfileEquipmentInput = {
    id: equipmentRow.id,
    make: equipmentRow.make,
    model: equipmentRow.model,
    fabricationYear: equipmentRow.fabricationYear,
    totalOperatingHours: equipmentRow.totalOperatingHours != null ? Number(equipmentRow.totalOperatingHours) : null,
    operationModeDefault: (equipmentRow.operationModeDefault ?? 'CAMPO') as OperationMode,
  }

  const data = await reader.listProfileWindowData(equipmentId)
  const historyFacts: ProfileHistoryFactInput[] = []
  const profileInspections: ProfileInspectionInput[] = data.terminal.map(({ inspection, snapshot, checklist }) => {
    for (const verdict of snapshot.guardianVerdicts as string[]) {
      if (verdict === 'PHASH_DUPLICATE' || verdict === 'GPS_DIVERGENT' || verdict === 'SERIAL_MISMATCH') {
        historyFacts.push({
          code: verdict,
          occurredAt: inspection.occurredAt.toISOString(),
          severity: 'WARNING',
          detail: `fato do guardião na vistoria ${inspection.id}`,
        })
      }
    }
    return {
      inspectionId: inspection.id,
      occurredAt: inspection.occurredAt.toISOString(),
      status: inspection.status as InspectionStatus,
      rubricVersion: snapshot.rubricVersion,
      promptVersion: snapshot.promptVersion,
      riskScore: snapshot.riskScore,
      classification: snapshot.classification as ProfileInspectionInput['classification'],
      axis: snapshot.axisFactors as ProfileInspectionInput['axis'],
      divergence: (snapshot.divergence ?? []) as string[],
      evidenceFlags: (snapshot.evidenceFlags ?? []) as ProfileInspectionInput['evidenceFlags'],
      aiConfidence: snapshot.aiConfidence,
      needsHumanReview: snapshot.needsHumanReview,
      checklistSummary: checklist ?? null,
      weatherRiskLevel: null,
    }
  })

  const latestPendingReview: LatestPendingReviewInput | null = data.latestPendingReview
    ? { inspectionId: data.latestPendingReview.id, occurredAt: data.latestPendingReview.occurredAt.toISOString() }
    : null

  return {
    equipment: equipmentInput,
    inspections: profileInspections,
    latestPendingReview,
    historyFacts,
    reason,
  }
}

export { TERMINAL_WINDOW_STATUSES }
