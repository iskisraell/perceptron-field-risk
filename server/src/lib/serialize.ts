/**
 * serialize.ts — mapeia linhas do banco (Oracle FR_*, camelCase via OracleAppReader)
 * para os DTOs REST (camelCase, convenção do `openapi.yaml`). Contratos do Gemini
 * (formato B) persistem em snake_case; os DTOs de análise preservam os campos
 * obrigatórios do OpenAPI (`evidence_flags`, `ai_confidence`, `needs_human_review`) — C9.
 *
 * S9 / ADR-0005: os tipos de linha são os row-types do `oracle-app-reader` (FR_*) e
 * tipos locais explícitos — nenhuma dependência do schema Drizzle/Postgres.
 */

import type { Page } from '../types/contracts'
import type {
  ChecklistItemInput,
  CalendarEvent,
  Classification,
  EquipmentProfileVerdict,
  EvidenceFlag,
  EvidenceSlot,
  EvidenceStatus,
  FormatBAxis,
  GenerationConfig,
  GpsPoint,
  Inspection,
  InspectionStatus,
  OperationMode,
  PhotoHashes,
  SealStatus,
  SealReason,
  Trend,
  ProfileWindow,
} from '../types/contracts'

import { resolveSealExpiryWarning } from './seal-expiry'

// Tipos de linha Oracle (definidos no `oracle-app-reader`) + tipos locais explícitos.
import type {
  OracleEquipmentRow,
  OracleEvidenceRow,
  OracleFarmRow,
  OracleGeminiAnalysisRow,
  OracleInspectionRow,
  OracleProfileRow,
  OracleScoreSnapshotRow,
  OracleSealRow,
} from './oracle-app-reader'

export type InspectionRow = OracleInspectionRow
export type EvidenceRow = OracleEvidenceRow
export type EquipmentRow = OracleEquipmentRow
export type EquipmentProfileRow = OracleProfileRow & { window: ProfileWindow }
export type FarmRow = OracleFarmRow
export type GeminiAnalysisRow = OracleGeminiAnalysisRow
export type ScoreSnapshotRow = OracleScoreSnapshotRow
export type SealRow = OracleSealRow

/** Decisão do revisor — tipo local explícito (sem equivalente FR_* no reader ainda). */
export interface ReviewerDecisionRow {
  id: string
  inspectionId: string
  reviewerId: string
  decision: string
  comments: string
  evidenceReviewed: unknown
  decidedAt: Date
}

/** Item do catálogo de checklist (tipo local explícito). */
export interface ChecklistCatalogRow {
  itemCode: string
  labelPt: string
  axis: string
  isCriticalFailure: boolean
  weight: number
  active: boolean
  sortOrder: number
}

/** Item de checklist da vistoria (tipo local explícito). */
export interface InspectionChecklistRow {
  id: number
  inspectionId: string
  itemCode: string
  passed: boolean
}

// ---------------------------------------------------------------------------
// GPS / checklist
// ---------------------------------------------------------------------------

export function serializeGps(row: { gpsLat?: number | string | null; gpsLng?: number | string | null; gpsAccuracyM?: number | string | null }): GpsPoint | undefined {
  if (row.gpsLat == null || row.gpsLng == null) return undefined
  return {
    lat: Number(row.gpsLat),
    lng: Number(row.gpsLng),
    accuracyM: row.gpsAccuracyM != null ? Number(row.gpsAccuracyM) : 0,
  }
}

export function serializeChecklistItem(row: { itemCode: string; passed: boolean }): ChecklistItemInput {
  return { itemCode: row.itemCode, passed: row.passed }
}

// ---------------------------------------------------------------------------
// Evidência
// ---------------------------------------------------------------------------

export function serializeEvidence(row: EvidenceRow) {
  return {
    id: row.id,
    uploadId: row.uploadId,
    inspectionId: row.inspectionId,
    slot: row.slot as EvidenceSlot,
    status: row.status as EvidenceStatus,
    sha256: row.sha256,
    sizeBytes: row.sizeBytes,
    phash: row.phash ?? null,
    analyzedAt: row.analyzedAt ? row.analyzedAt.toISOString() : null,
  }
}

// ---------------------------------------------------------------------------
// Análise Gemini (formato B) — C9: campos obrigatórios do OpenAPI em snake_case
// ---------------------------------------------------------------------------

export function serializeGeminiAnalysis(row: GeminiAnalysisRow) {
  return {
    riskScore: row.riskScore,
    classification: row.classification as Classification,
    axis: row.axisFactors as FormatBAxis,
    divergence: (row.divergence ?? []) as string[],
    evidence_flags: (row.evidenceFlags ?? []) as EvidenceFlag[],
    ai_confidence: row.aiConfidence,
    needs_human_review: row.needsHumanReview,
    recommendation: row.recommendation ?? '',
  }
}

// ---------------------------------------------------------------------------
// Snapshot de score
// ---------------------------------------------------------------------------

export function serializeScoreSnapshot(row: ScoreSnapshotRow) {
  return {
    inspectionId: row.inspectionId,
    riskScore: row.riskScore,
    classification: row.classification as Classification,
    recommendation: row.recommendation ?? undefined,
    promptVersion: row.promptVersion,
    schemaVersion: row.schemaVersion,
    rubricVersion: row.rubricVersion,
    generationConfig: (row.generationConfig ?? undefined) as GenerationConfig | undefined,
    photoHashes: (row.photoHashes ?? undefined) as PhotoHashes | undefined,
    configHash: row.configHash ?? undefined,
    rowHash: row.rowHash,
    prevHash: row.prevHash ?? null,
  }
}

// ---------------------------------------------------------------------------
// Vistoria
// ---------------------------------------------------------------------------

export interface SerializeInspectionExtras {
  checklist?: ChecklistItemInput[]
  evidence?: EvidenceRow[]
  geminiAnalysis?: GeminiAnalysisRow
  scoreSnapshot?: ScoreSnapshotRow
  /** Revisor não enxerga o operador (api-contract §3.3). */
  hideOperator?: boolean
}

export type InspectionRowOrPartial = InspectionRow | Omit<InspectionRow, 'operatorId'>

export function serializeInspection(row: InspectionRowOrPartial, extras: SerializeInspectionExtras = {}): Inspection {
  const operatorId = 'operatorId' in row ? row.operatorId : undefined
  return {
    id: row.id,
    clientRequestId: row.clientRequestId,
    equipmentId: row.equipmentId,
    farmId: row.farmId,
    operatorId: extras.hideOperator ? undefined : operatorId,
    operationMode: (row.operationMode ?? 'CAMPO') as OperationMode,
    status: row.status as InspectionStatus,
    gps: serializeGps(row),
    checklist: extras.checklist,
    evidence: extras.evidence?.map(serializeEvidence),
    geminiAnalysis: extras.geminiAnalysis ? serializeGeminiAnalysis(extras.geminiAnalysis) : undefined,
    scoreSnapshot: extras.scoreSnapshot ? serializeScoreSnapshot(extras.scoreSnapshot) : undefined,
    occurredAt: row.occurredAt.toISOString(),
    submittedAt: row.submittedAt ? row.submittedAt.toISOString() : undefined,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  }
}

// ---------------------------------------------------------------------------
// Equipamento
// ---------------------------------------------------------------------------

export interface SerializeEquipmentExtras {
  myInspectionCount?: number
  /** Evidência LATERAL_VIEW mais recente do ativo (capa da miniatura — lista). */
  latestLateralEvidenceId?: string | null
}

export function serializeEquipment(row: EquipmentRow, extras: SerializeEquipmentExtras = {}) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    make: row.make,
    model: row.model,
    serialNumber: row.serialNumber,
    fabricationYear: row.fabricationYear,
    totalOperatingHours: row.totalOperatingHours ?? undefined,
    operationModeDefault: (row.operationModeDefault ?? 'CAMPO') as OperationMode,
    status: row.status,
    currentFarmId: row.currentFarmId ?? undefined,
    /** Disponível somente quando o backend já gerou o perfil do ativo (ADR-0002). */
    hasProfile: row.currentProfileId != null,
    latestLateralEvidenceId: extras.latestLateralEvidenceId ?? null,
    myInspectionCount: extras.myInspectionCount ?? 0,
  }
}

// ---------------------------------------------------------------------------
// Fazenda
// ---------------------------------------------------------------------------

export interface SerializeFarmExtras {
  /** Cerca operacional ativa embutida na lista (evita um GET /geofence por fazenda). */
  hasGeofence?: boolean
  geofenceVersion?: number | null
}

export function serializeFarm(row: FarmRow & { cropType?: string | null }, extras: SerializeFarmExtras = {}) {
  return {
    id: row.id,
    /** Org dona da fazenda — expõe o "cliente" para a frota por cliente do revisor (S4). */
    organizationId: row.organizationId ?? undefined,
    name: row.name,
    city: row.city ?? '',
    uf: row.uf ?? '',
    region: row.region ?? undefined,
    cep: row.cep ?? undefined,
    lat: row.lat != null ? Number(row.lat) : undefined,
    lng: row.lng != null ? Number(row.lng) : undefined,
    cropType: row.cropType ?? undefined,
    active: row.active,
    hasGeofence: extras.hasGeofence ?? false,
    geofenceVersion: extras.geofenceVersion ?? null,
  }
}

// ---------------------------------------------------------------------------
// Perfil do equipamento (ADR-0002 / C1)
// ---------------------------------------------------------------------------

export interface SerializeEquipmentProfileExtras {
  currentSeal?: SealRow | null
  /** Injeção de tempo para teste determinístico do aviso de vencimento (S2b). Default: agora. */
  now?: Date
}

export function serializeEquipmentProfile(row: EquipmentProfileRow, extras: SerializeEquipmentProfileExtras = {}) {
  const v = row.verdictJson as EquipmentProfileVerdict
  const w = row.window
  const currentSeal = extras.currentSeal
    ? {
        id: extras.currentSeal.id,
        status: extras.currentSeal.status as SealStatus,
        validUntil: extras.currentSeal.validUntil?.toISOString(),
        // S2b: sinal de estado do selo, aditivo e opcional. Nunca score/classificação.
        expiryWarning: resolveSealExpiryWarning(extras.currentSeal.validUntil, extras.now) ?? undefined,
      }
    : null
  return {
    equipmentId: row.equipmentId,
    profileVersion: row.profileVersion,
    assetScore: row.assetScore,
    assetClassification: row.assetClassification as Classification,
    trend: row.trend as Trend,
    trendBasis: v.trend_basis,
    axisSummary: v.axis_summary,
    compliance: {
      consistent: v.compliance.consistent,
      consistentAxis: v.compliance.consistent_axis,
      inconsistentAxis: v.compliance.inconsistent_axis,
      observations: v.compliance.observations,
    },
    historyFlags: v.history_flags,
    seal: {
      eligible: v.seal.eligible,
      reason: v.seal.reason,
      blockingFlags: v.seal.blocking_flags,
    },
    awaitingReview: v.awaiting_review,
    recommendation: v.recommendation,
    aiConfidence: v.ai_confidence,
    needsHumanReview: v.needs_human_review,
    window: {
      includedCount: w.included_count,
      minAt: w.min_at,
      maxAt: w.max_at,
      pendingReviewCount: w.pending_review_count,
    },
    currentSeal,
    generatedAt: row.createdAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Decisão do revisor
// ---------------------------------------------------------------------------

export function serializeReviewerDecision(row: ReviewerDecisionRow) {
  return {
    id: row.id,
    inspectionId: row.inspectionId,
    reviewerId: row.reviewerId,
    decision: row.decision,
    comments: row.comments,
    evidenceReviewed: row.evidenceReviewed,
    decidedAt: row.decidedAt.toISOString(),
  }
}

// ---------------------------------------------------------------------------
// Paginação
// ---------------------------------------------------------------------------

export function serializePage<T>(data: T[], page: number, pageSize: number, total: number): Page<T> {
  return { data, page, pageSize, total, hasMore: page * pageSize < total }
}

// ---------------------------------------------------------------------------
// Dossiê público (C13/LGPD) — NUNCA expõe serial, cidade/região, GPS, operador
// ---------------------------------------------------------------------------

export interface DossierSource {
  equipment: Pick<EquipmentRow, 'make' | 'model' | 'fabricationYear' | 'totalOperatingHours'>
  profile?: Pick<EquipmentProfileRow, 'assetScore' | 'assetClassification' | 'trend' | 'verdictJson'> | null
  seal?: { status: SealStatus; reason: SealReason; validUntil?: Date } | null
  inspections?: Array<{ occurredAt: Date; operationMode: string; classification: string; riskScore: number; sealDecision: string | null }>
  /**
   * B-1: existe evidência LATERAL_VIEW pública para este ativo. A foto em si é
   * servida por `GET /api/public/dossiers/:token/photo` (token é a credencial);
   * nunca devolvemos URL assinada nem bytes no JSON.
   */
  photoAvailable?: boolean
}

export const DOSSIER_DISCLAIMER = 'O selo não constitui laudo técnico.'

export function serializeDossier(src: DossierSource) {
  const verdict = src.profile?.verdictJson as EquipmentProfileVerdict | undefined
  return {
    equipment: {
      make: src.equipment.make,
      model: src.equipment.model,
      fabricationYear: src.equipment.fabricationYear,
      totalOperatingHours: src.equipment.totalOperatingHours ?? undefined,
    },
    profile: {
      assetScore: src.profile?.assetScore,
      assetClassification: (src.profile?.assetClassification ?? verdict?.asset_classification) as Classification | undefined,
      trend: (src.profile?.trend ?? verdict?.trend) as Trend | undefined,
      seal: src.seal
        ? {
            status: src.seal.status,
            reason: src.seal.reason,
            validUntil: src.seal.validUntil?.toISOString(),
          }
        : undefined,
    },
    inspections: src.inspections?.map((i) => ({
      date: i.occurredAt.toISOString(),
      operationMode: i.operationMode as OperationMode,
      classification: i.classification as Classification,
      riskScore: i.riskScore,
      sealDecision: i.sealDecision ?? undefined,
    })),
    photoAvailable: src.photoAvailable ?? false,
    disclaimer: DOSSIER_DISCLAIMER,
  }
}

// ---------------------------------------------------------------------------
// Calendário de análises (P0) — período → eventos com score de vistoria (evento)
// ---------------------------------------------------------------------------

export interface CalendarEventSource {
  inspection: InspectionRowOrPartial
  snapshot: ScoreSnapshotRow
}

/** Mapeia (vistoria + snapshot) → `CalendarEvent`. `occurredAt` é a base do calendário (C4). */
export function serializeCalendarEvent({ inspection, snapshot }: CalendarEventSource): CalendarEvent {
  return {
    inspectionId: inspection.id,
    occurredAt: inspection.occurredAt.toISOString(),
    equipmentId: inspection.equipmentId,
    farmId: inspection.farmId,
    status: inspection.status as InspectionStatus,
    riskScore: snapshot.riskScore,
    classification: snapshot.classification as Classification,
    criticalFailuresCount: snapshot.criticalFailuresCount,
    needsHumanReview: snapshot.needsHumanReview,
  }
}

// Re-export de types úteis
export type { PhotoHashes }
