/**
 * Leitor operacional Oracle para as tabelas FR_*.
 *
 * Este módulo é deliberadamente read-only. Ele não consulta as tabelas legadas
 * de telemetria e não tenta emular Drizzle: os binds são nomeados, os nomes de
 * tabela/coluna são constantes e o resultado é convertido para o mesmo modelo
 * que os serializers REST já usam no Postgres.
 */

import oracledb from 'oracledb'

import { getOraclePool } from './oracle'
import type { ReviewerScopeEntry } from './context'

export interface OracleAppConnection {
  execute(sql: string, binds?: Record<string, unknown>, options?: Record<string, unknown>): Promise<{ rows?: unknown[] }>
  close(): Promise<void>
}

export type OracleAppConnectionFactory = () => Promise<OracleAppConnection>

export interface OracleUser {
  id: string
  clerkId: string
  email: string
  name: string
  role: string
  orgIds: string[]
}

export interface OracleMembership {
  organizationId: string
  userId: string
  role: string
  status: string
}

export interface OracleFarmRow {
  id: string
  organizationId: string
  name: string
  city: string | null
  uf: string | null
  region: string | null
  cep: string | null
  lat: number | null
  lng: number | null
  cropType: string | null
  active: boolean
  createdAt: Date
}

export interface OracleEquipmentRow {
  id: string
  organizationId: string
  currentFarmId: string | null
  name: string
  type: string
  make: string
  model: string
  serialNumber: string
  fabricationYear: number
  totalOperatingHours: number | null
  operationModeDefault: string | null
  status: string
  currentProfileId: string | null
  currentSealId: string | null
  createdAt: Date
  updatedAt: Date
}

export interface OracleInspectionRow {
  id: string
  equipmentId: string
  farmId: string
  operatorId: string
  clientRequestId: string
  operationMode: string | null
  status: string
  gpsLat: number | null
  gpsLng: number | null
  gpsAccuracyM: number | null
  sidecarJson: unknown
  contextJson: unknown
  occurredAt: Date
  startedAt: Date
  submittedAt: Date | null
  processedAt: Date | null
  completedAt: Date | null
  failureReason: string | null
  supersededBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface OracleEvidenceRow {
  id: string
  inspectionId: string | null
  uploadId: string
  slot: string
  contentType: string
  sizeBytes: number
  sha256: string
  phash: string
  exifDeclared: unknown
  declaredQuality: string
  status: string
  analysisAttempts: number
  analyzedAt: Date | null
  analysisFailure: string | null
  createdAt: Date
}

export interface OracleScoreSnapshotRow {
  id: string
  inspectionId: string
  geminiAnalysisId: string
  riskScore: number
  classification: string
  axisFactors: unknown
  divergence: unknown
  evidenceFlags: unknown
  recommendation: string | null
  aiConfidence: number
  needsHumanReview: boolean
  guardianVerdicts: unknown
  guardianReviewRequired: boolean
  criticalFailuresCount: number
  evidenceConfidence: number | null
  rowHash: string
  prevHash: string | null
  promptHash: string | null
  promptVersion: string
  schemaVersion: string
  rubricVersion: string
  generationConfig: unknown
  photoHashes: unknown
  configHash: string | null
  createdAt: Date
}

export interface OracleGeminiAnalysisRow {
  id: string
  inspectionId: string
  attempt: number
  model: string
  modelVersion: string | null
  finishReason: string
  riskScore: number
  classification: string
  aiConfidence: number
  needsHumanReview: boolean
  recommendation: string | null
  axisFactors: unknown
  divergence: unknown
  evidenceFlags: unknown
  photoQuality: unknown
  rawResponse: unknown
  promptHash: string | null
  promptVersion: string
  schemaVersion: string
  rubricVersion: string
  generationConfig: unknown
  photoHashes: unknown
  createdAt: Date
}

export interface OracleProfileRow {
  id: string
  equipmentId: string
  recomputeReason: string
  recomputeKey: string
  configHash: string
  profileVersion: string
  window: unknown
  verdictJson: unknown
  assetScore: number
  assetClassification: string
  trend: string
  sealEligible: boolean
  aiConfidence: number | null
  needsHumanReview: boolean
  model: string
  modelVersion: string
  finishReason: string | null
  rowHash: string
  prevHash: string | null
  supersededBy: string | null
  createdAt: Date
}

export interface OracleSealRow {
  id: string
  equipmentId: string
  inspectionId: string
  scoreSnapshotId: string
  equipmentProfileId: string | null
  reviewerDecisionId: string | null
  status: string
  emittedAt: Date | null
  validUntil: Date | null
  issuedBy: string
  overrideByHuman: boolean
  overrideReason: string | null
  revocationReason: string | null
  revokedAt: Date | null
  revokedBy: string | null
  tokenHash: string
  sealHash: string
  prevSealHash: string | null
  sealSignature: unknown
  createdAt: Date
}

export interface OracleChecklistRow {
  itemCode: string
  passed: boolean
}

// ---------------------------------------------------------------------------
// Operação de campo (S3/S4) — FR_OPERATIONS / FR_OPERATION_EVENTS / FR_METER_READINGS
// ---------------------------------------------------------------------------

export interface OracleOperationRow {
  id: string
  organizationId: string
  farmId: string
  equipmentId: string
  operatorId: string
  openingInspectionId: string | null
  status: string
  startedAt: Date | null
  pausedAt: Date | null
  resumedAt: Date | null
  finishedAt: Date | null
  cancelledAt: Date | null
  finalMeterReading: number | null
  createdAt: Date
  updatedAt: Date
}

export interface OracleOperationEventRow {
  id: number
  operationId: string
  eventType: string
  occurredAt: Date
  requestId: string | null
  createdAt: Date
}

export interface OracleMeterReadingRow {
  id: string
  equipmentId: string
  operationId: string | null
  inspectionId: string | null
  valueHours: number
  capturedAt: Date
  source: string
  provenance: string | null
  quality: string | null
  operatorId: string | null
  isEstimated: boolean
  idempotencyKey: string | null
  createdAt: Date
}

export interface OracleAlertRow {
  id: string
  organizationId: string | null
  farmId: string | null
  equipmentId: string | null
  operationId: string | null
  severity: string
  type: string
  title: string
  detail: string | null
  action: string | null
  status: string
  dedupeKey: string
  occurredAt: Date
  replayId: string | null
  source: string
  provenance: string | null
  createdAt: Date
}

/** Linha de listagem de operação — join leve com equipamento/fazenda. */
export interface OracleOperationListItem {
  operation: OracleOperationRow
  equipment: { id: string; make: string; model: string; serialNumber: string } | null
  farm: { id: string; name: string } | null
}

/** Pedido de papel (`FR_ROLE_REQUESTS`) — inclui o usuário do join no console (ADR-0006). */
export interface OracleRoleRequestRow {
  id: string
  userId: string
  clerkId: string
  requestedRole: string
  status: string
  note: string | null
  decidedBy: string | null
  decisionNote: string | null
  requestedAt: Date
  decidedAt: Date | null
  userName: string | null
  userEmail: string | null
}

export interface OracleInspectionFull {
  inspection: OracleInspectionRow
  evidence: OracleEvidenceRow[]
  checklist: OracleChecklistRow[]
  geminiAnalysis: OracleGeminiAnalysisRow | null
  scoreSnapshot: OracleScoreSnapshotRow | null
}

export interface OracleScoredInspection {
  inspection: OracleInspectionRow
  snapshot: OracleScoreSnapshotRow
  equipment: OracleEquipmentRow
  farm: OracleFarmRow
  profile: OracleProfileRow | null
  activeSeal: OracleSealRow | null
}

interface OracleRow {
  [key: string]: unknown
}

const INSPECTION_COLUMNS = [
  'ID', 'EQUIPMENT_ID', 'FARM_ID', 'OPERATOR_ID', 'CLIENT_REQUEST_ID', 'OPERATION_MODE', 'STATUS',
  'GPS_LAT', 'GPS_LNG', 'GPS_ACCURACY_M', 'SIDECAR_JSON', 'CONTEXT_JSON', 'OCCURRED_AT', 'STARTED_AT',
  'SUBMITTED_AT', 'PROCESSED_AT', 'COMPLETED_AT', 'FAILURE_REASON', 'SUPERSEDED_BY', 'CREATED_AT', 'UPDATED_AT',
]

const SCORE_COLUMNS = [
  'ID', 'INSPECTION_ID', 'GEMINI_ANALYSIS_ID', 'RISK_SCORE', 'CLASSIFICATION', 'AXIS_FACTORS', 'DIVERGENCE',
  'EVIDENCE_FLAGS', 'RECOMMENDATION', 'AI_CONFIDENCE', 'NEEDS_HUMAN_REVIEW', 'GUARDIAN_VERDICTS',
  'GUARDIAN_REVIEW_REQUIRED', 'CRITICAL_FAILURES_COUNT', 'EVIDENCE_CONFIDENCE', 'ROW_HASH', 'PREV_HASH',
  'PROMPT_HASH', 'PROMPT_VERSION', 'SCHEMA_VERSION', 'RUBRIC_VERSION', 'GENERATION_CONFIG', 'PHOTO_HASHES',
  'CONFIG_HASH', 'CREATED_AT',
]

const JSON_COLUMNS = [
  'SIDECAR_JSON', 'CONTEXT_JSON', 'EXIF_DECLARED', 'AXIS_FACTORS', 'DIVERGENCE', 'EVIDENCE_FLAGS',
  'PHOTO_QUALITY', 'RAW_RESPONSE', 'GENERATION_CONFIG', 'PHOTO_HASHES', 'GUARDIAN_VERDICTS', 'WINDOW',
  'VERDICT_JSON', 'EVIDENCE_REVIEWED', 'SEAL_SIGNATURE',
]

function value(row: OracleRow, name: string): unknown {
  return row[name] ?? row[name.toUpperCase()] ?? row[name.toLowerCase()]
}

function textValue(row: OracleRow, name: string, fallback = ''): string {
  const result = value(row, name)
  return result == null ? fallback : String(result)
}

function nullableText(row: OracleRow, name: string): string | null {
  const result = value(row, name)
  return result == null ? null : String(result)
}

function numberValue(row: OracleRow, name: string, fallback = 0): number {
  const result = Number(value(row, name))
  return Number.isFinite(result) ? result : fallback
}

function nullableNumber(row: OracleRow, name: string): number | null {
  const raw = value(row, name)
  if (raw == null || raw === '') return null
  const result = Number(raw)
  return Number.isFinite(result) ? result : null
}

function booleanValue(row: OracleRow, name: string): boolean {
  const raw = value(row, name)
  return raw === true || raw === 1 || raw === '1' || String(raw).toUpperCase() === 'Y' || String(raw).toUpperCase() === 'TRUE'
}

function dateValue(row: OracleRow, name: string): Date {
  const raw = value(row, name)
  const result = raw instanceof Date ? raw : new Date(String(raw))
  if (Number.isNaN(result.getTime())) throw new Error(`Oracle data inválida em ${name}`)
  return result
}

function nullableDate(row: OracleRow, name: string): Date | null {
  const raw = value(row, name)
  if (raw == null) return null
  const result = raw instanceof Date ? raw : new Date(String(raw))
  return Number.isNaN(result.getTime()) ? null : result
}

function jsonValue(row: OracleRow, name: string): unknown {
  const raw = value(row, name)
  if (raw == null) return null
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return raw
    }
  }
  if (Buffer.isBuffer(raw)) return jsonValue({ value: raw.toString('utf8') }, 'value')
  return raw
}

function bindList(prefix: string, values: string[]): { sql: string; binds: Record<string, unknown> } {
  const binds: Record<string, unknown> = {}
  const names = values.map((entry, index) => {
    const name = `${prefix}${index}`
    binds[name] = entry
    return `:${name}`
  })
  return { sql: names.join(', '), binds }
}

function clobFetchInfo(columns: string[]): Record<string, { type: unknown }> {
  return Object.fromEntries(columns.map((column) => [column, { type: oracledb.STRING }]))
}

function optionsFor(columns: string[] = []): Record<string, unknown> {
  return {
    outFormat: oracledb.OUT_FORMAT_OBJECT,
    ...(columns.length > 0 ? { fetchInfo: clobFetchInfo(columns) } : {}),
  }
}

function mapUser(row: OracleRow): OracleUser {
  return { id: textValue(row, 'ID'), clerkId: textValue(row, 'CLERK_ID'), email: nullableText(row, 'EMAIL') ?? '', name: textValue(row, 'NAME'), role: textValue(row, 'ROLE'), orgIds: [] }
}

function mapFarm(row: OracleRow): OracleFarmRow {
  return {
    id: textValue(row, 'ID'), organizationId: textValue(row, 'ORGANIZATION_ID'), name: textValue(row, 'NAME'),
    city: nullableText(row, 'CITY'), uf: nullableText(row, 'UF'), region: nullableText(row, 'REGION'), cep: nullableText(row, 'CEP'),
    lat: nullableNumber(row, 'LAT'), lng: nullableNumber(row, 'LNG'), cropType: nullableText(row, 'CROP_TYPE'),
    active: booleanValue(row, 'ACTIVE'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapEquipment(row: OracleRow): OracleEquipmentRow {
  return {
    id: textValue(row, 'ID'), organizationId: textValue(row, 'ORGANIZATION_ID'), currentFarmId: nullableText(row, 'CURRENT_FARM_ID'),
    name: textValue(row, 'NAME'), type: textValue(row, 'TYPE'), make: textValue(row, 'MAKE'), model: textValue(row, 'MODEL'),
    serialNumber: textValue(row, 'SERIAL_NUMBER'), fabricationYear: numberValue(row, 'FABRICATION_YEAR'),
    totalOperatingHours: nullableNumber(row, 'TOTAL_OPERATING_HOURS'), operationModeDefault: nullableText(row, 'OPERATION_MODE_DEFAULT'),
    status: textValue(row, 'STATUS'), currentProfileId: nullableText(row, 'CURRENT_PROFILE_ID'), currentSealId: nullableText(row, 'CURRENT_SEAL_ID'),
    createdAt: dateValue(row, 'CREATED_AT'), updatedAt: dateValue(row, 'UPDATED_AT'),
  }
}

function mapInspection(row: OracleRow): OracleInspectionRow {
  return {
    id: textValue(row, 'ID'), equipmentId: textValue(row, 'EQUIPMENT_ID'), farmId: textValue(row, 'FARM_ID'), operatorId: textValue(row, 'OPERATOR_ID'),
    clientRequestId: textValue(row, 'CLIENT_REQUEST_ID'), operationMode: nullableText(row, 'OPERATION_MODE'), status: textValue(row, 'STATUS'),
    gpsLat: nullableNumber(row, 'GPS_LAT'), gpsLng: nullableNumber(row, 'GPS_LNG'), gpsAccuracyM: nullableNumber(row, 'GPS_ACCURACY_M'),
    sidecarJson: jsonValue(row, 'SIDECAR_JSON'), contextJson: jsonValue(row, 'CONTEXT_JSON'), occurredAt: dateValue(row, 'OCCURRED_AT'),
    startedAt: dateValue(row, 'STARTED_AT'), submittedAt: nullableDate(row, 'SUBMITTED_AT'), processedAt: nullableDate(row, 'PROCESSED_AT'),
    completedAt: nullableDate(row, 'COMPLETED_AT'), failureReason: nullableText(row, 'FAILURE_REASON'), supersededBy: nullableText(row, 'SUPERSEDED_BY'),
    createdAt: dateValue(row, 'CREATED_AT'), updatedAt: dateValue(row, 'UPDATED_AT'),
  }
}

function mapEvidence(row: OracleRow): OracleEvidenceRow {
  return {
    id: textValue(row, 'ID'), inspectionId: nullableText(row, 'INSPECTION_ID'), uploadId: textValue(row, 'UPLOAD_ID'), slot: textValue(row, 'SLOT'),
    contentType: textValue(row, 'CONTENT_TYPE'), sizeBytes: numberValue(row, 'SIZE_BYTES'), sha256: textValue(row, 'SHA256'), phash: textValue(row, 'PHASH'),
    exifDeclared: jsonValue(row, 'EXIF_DECLARED'), declaredQuality: textValue(row, 'DECLARED_QUALITY'), status: textValue(row, 'STATUS'),
    analysisAttempts: numberValue(row, 'ANALYSIS_ATTEMPTS'), analyzedAt: nullableDate(row, 'ANALYZED_AT'),
    analysisFailure: nullableText(row, 'ANALYSIS_FAILURE'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapScore(row: OracleRow): OracleScoreSnapshotRow {
  return {
    id: textValue(row, 'ID'), inspectionId: textValue(row, 'INSPECTION_ID'), geminiAnalysisId: textValue(row, 'GEMINI_ANALYSIS_ID'),
    riskScore: numberValue(row, 'RISK_SCORE'), classification: textValue(row, 'CLASSIFICATION'), axisFactors: jsonValue(row, 'AXIS_FACTORS'),
    divergence: jsonValue(row, 'DIVERGENCE') ?? [], evidenceFlags: jsonValue(row, 'EVIDENCE_FLAGS') ?? [], recommendation: nullableText(row, 'RECOMMENDATION'),
    aiConfidence: numberValue(row, 'AI_CONFIDENCE'), needsHumanReview: booleanValue(row, 'NEEDS_HUMAN_REVIEW'), guardianVerdicts: jsonValue(row, 'GUARDIAN_VERDICTS') ?? [],
    guardianReviewRequired: booleanValue(row, 'GUARDIAN_REVIEW_REQUIRED'), criticalFailuresCount: numberValue(row, 'CRITICAL_FAILURES_COUNT'),
    evidenceConfidence: nullableNumber(row, 'EVIDENCE_CONFIDENCE'), rowHash: textValue(row, 'ROW_HASH'), prevHash: nullableText(row, 'PREV_HASH'),
    promptHash: nullableText(row, 'PROMPT_HASH'), promptVersion: textValue(row, 'PROMPT_VERSION'), schemaVersion: textValue(row, 'SCHEMA_VERSION'),
    rubricVersion: textValue(row, 'RUBRIC_VERSION'), generationConfig: jsonValue(row, 'GENERATION_CONFIG'), photoHashes: jsonValue(row, 'PHOTO_HASHES'),
    configHash: nullableText(row, 'CONFIG_HASH'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapGemini(row: OracleRow): OracleGeminiAnalysisRow {
  return {
    id: textValue(row, 'ID'), inspectionId: textValue(row, 'INSPECTION_ID'), attempt: numberValue(row, 'ATTEMPT', 1), model: textValue(row, 'MODEL'),
    modelVersion: nullableText(row, 'MODEL_VERSION'), finishReason: textValue(row, 'FINISH_REASON'), riskScore: numberValue(row, 'RISK_SCORE'),
    classification: textValue(row, 'CLASSIFICATION'), aiConfidence: numberValue(row, 'AI_CONFIDENCE'), needsHumanReview: booleanValue(row, 'NEEDS_HUMAN_REVIEW'),
    recommendation: nullableText(row, 'RECOMMENDATION'), axisFactors: jsonValue(row, 'AXIS_FACTORS'), divergence: jsonValue(row, 'DIVERGENCE') ?? [],
    evidenceFlags: jsonValue(row, 'EVIDENCE_FLAGS') ?? [], photoQuality: jsonValue(row, 'PHOTO_QUALITY'), rawResponse: jsonValue(row, 'RAW_RESPONSE'),
    promptHash: nullableText(row, 'PROMPT_HASH'), promptVersion: textValue(row, 'PROMPT_VERSION'), schemaVersion: textValue(row, 'SCHEMA_VERSION'),
    rubricVersion: textValue(row, 'RUBRIC_VERSION'), generationConfig: jsonValue(row, 'GENERATION_CONFIG'), photoHashes: jsonValue(row, 'PHOTO_HASHES'),
    createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapProfile(row: OracleRow): OracleProfileRow {
  return {
    id: textValue(row, 'ID'), equipmentId: textValue(row, 'EQUIPMENT_ID'), recomputeReason: textValue(row, 'RECOMPUTE_REASON'), recomputeKey: textValue(row, 'RECOMPUTE_KEY'),
    configHash: textValue(row, 'CONFIG_HASH'), profileVersion: textValue(row, 'PROFILE_VERSION'), window: jsonValue(row, 'WINDOW') ?? {}, verdictJson: jsonValue(row, 'VERDICT_JSON') ?? {},
    assetScore: numberValue(row, 'ASSET_SCORE'), assetClassification: textValue(row, 'ASSET_CLASSIFICATION'), trend: textValue(row, 'TREND'), sealEligible: booleanValue(row, 'SEAL_ELIGIBLE'),
    aiConfidence: nullableNumber(row, 'AI_CONFIDENCE'), needsHumanReview: booleanValue(row, 'NEEDS_HUMAN_REVIEW'), model: textValue(row, 'MODEL'), modelVersion: textValue(row, 'MODEL_VERSION'),
    finishReason: nullableText(row, 'FINISH_REASON'), rowHash: textValue(row, 'ROW_HASH'), prevHash: nullableText(row, 'PREV_HASH'), supersededBy: nullableText(row, 'SUPERSEDED_BY'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapSeal(row: OracleRow): OracleSealRow {
  return {
    id: textValue(row, 'ID'), equipmentId: textValue(row, 'EQUIPMENT_ID'), inspectionId: textValue(row, 'INSPECTION_ID'), scoreSnapshotId: textValue(row, 'SCORE_SNAPSHOT_ID'),
    equipmentProfileId: nullableText(row, 'EQUIPMENT_PROFILE_ID'), reviewerDecisionId: nullableText(row, 'REVIEWER_DECISION_ID'), status: textValue(row, 'STATUS'),
    emittedAt: nullableDate(row, 'EMITTED_AT'), validUntil: nullableDate(row, 'VALID_UNTIL'), issuedBy: textValue(row, 'ISSUED_BY'), overrideByHuman: booleanValue(row, 'OVERRIDE_BY_HUMAN'),
    overrideReason: nullableText(row, 'OVERRIDE_REASON'), revocationReason: nullableText(row, 'REVOCATION_REASON'), revokedAt: nullableDate(row, 'REVOKED_AT'), revokedBy: nullableText(row, 'REVOKED_BY'),
    tokenHash: textValue(row, 'TOKEN_HASH'), sealHash: textValue(row, 'SEAL_HASH'), prevSealHash: nullableText(row, 'PREV_SEAL_HASH'), sealSignature: jsonValue(row, 'SEAL_SIGNATURE'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapOperation(row: OracleRow): OracleOperationRow {
  return {
    id: textValue(row, 'ID'), organizationId: textValue(row, 'ORGANIZATION_ID'), farmId: textValue(row, 'FARM_ID'), equipmentId: textValue(row, 'EQUIPMENT_ID'),
    operatorId: textValue(row, 'OPERATOR_ID'), openingInspectionId: nullableText(row, 'OPENING_INSPECTION_ID'), status: textValue(row, 'STATUS'),
    startedAt: nullableDate(row, 'STARTED_AT'), pausedAt: nullableDate(row, 'PAUSED_AT'), resumedAt: nullableDate(row, 'RESUMED_AT'),
    finishedAt: nullableDate(row, 'FINISHED_AT'), cancelledAt: nullableDate(row, 'CANCELLED_AT'), finalMeterReading: nullableNumber(row, 'FINAL_METER_READING'),
    createdAt: dateValue(row, 'CREATED_AT'), updatedAt: dateValue(row, 'UPDATED_AT'),
  }
}

function mapOperationEvent(row: OracleRow): OracleOperationEventRow {
  return {
    id: numberValue(row, 'ID'), operationId: textValue(row, 'OPERATION_ID'), eventType: textValue(row, 'EVENT_TYPE'),
    occurredAt: dateValue(row, 'OCCURRED_AT'), requestId: nullableText(row, 'REQUEST_ID'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapMeterReading(row: OracleRow): OracleMeterReadingRow {
  return {
    id: textValue(row, 'ID'), equipmentId: textValue(row, 'EQUIPMENT_ID'), operationId: nullableText(row, 'OPERATION_ID'), inspectionId: nullableText(row, 'INSPECTION_ID'),
    valueHours: numberValue(row, 'VALUE_HOURS'), capturedAt: dateValue(row, 'CAPTURED_AT'), source: textValue(row, 'SOURCE'),
    provenance: nullableText(row, 'PROVENANCE'), quality: nullableText(row, 'QUALITY'), operatorId: nullableText(row, 'OPERATOR_ID'),
    isEstimated: booleanValue(row, 'IS_ESTIMATED'), idempotencyKey: nullableText(row, 'IDEMPOTENCY_KEY'), createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapAlert(row: OracleRow): OracleAlertRow {
  return {
    id: textValue(row, 'ID'),
    organizationId: nullableText(row, 'ORGANIZATION_ID'),
    farmId: nullableText(row, 'FARM_ID'),
    equipmentId: nullableText(row, 'EQUIPMENT_ID'),
    operationId: nullableText(row, 'OPERATION_ID'),
    severity: textValue(row, 'SEVERITY'),
    type: textValue(row, 'TYPE'),
    title: textValue(row, 'TITLE'),
    detail: nullableText(row, 'DETAIL'),
    action: nullableText(row, 'ACTION'),
    status: textValue(row, 'STATUS'),
    dedupeKey: textValue(row, 'DEDUPE_KEY'),
    occurredAt: dateValue(row, 'OCCURRED_AT'),
    replayId: nullableText(row, 'REPLAY_ID'),
    source: textValue(row, 'SOURCE'),
    provenance: nullableText(row, 'PROVENANCE'),
    createdAt: dateValue(row, 'CREATED_AT'),
  }
}

function mapRoleRequest(row: OracleRow): OracleRoleRequestRow {
  return {
    id: textValue(row, 'ID'),
    userId: textValue(row, 'USER_ID'),
    clerkId: textValue(row, 'CLERK_ID'),
    requestedRole: textValue(row, 'REQUESTED_ROLE'),
    status: textValue(row, 'STATUS'),
    note: nullableText(row, 'NOTE'),
    decidedBy: nullableText(row, 'DECIDED_BY'),
    decisionNote: nullableText(row, 'DECISION_NOTE'),
    requestedAt: dateValue(row, 'REQUESTED_AT'),
    decidedAt: nullableDate(row, 'DECIDED_AT'),
    userName: nullableText(row, 'USER_NAME'),
    userEmail: nullableText(row, 'USER_EMAIL'),
  }
}

export class OracleAppReader {
  constructor(private readonly connectionFactory: OracleAppConnectionFactory = async () => (await getOraclePool()).getConnection()) {}

  private async query<T extends OracleRow>(sql: string, binds: Record<string, unknown> = {}, jsonColumns: string[] = []): Promise<T[]> {
    const connection = await this.connectionFactory()
    try {
      const result = await connection.execute(sql, binds, optionsFor(jsonColumns))
      return (result.rows ?? []) as T[]
    } finally {
      await connection.close()
    }
  }

  async resolveUser(clerkId: string): Promise<OracleUser | null> {
    const rows = await this.query('SELECT ID, CLERK_ID, EMAIL, NAME, ROLE FROM FR_USERS WHERE CLERK_ID = :clerkId AND ACTIVE = 1 FETCH FIRST 1 ROWS ONLY', { clerkId })
    if (rows.length === 0) return null
    const user = mapUser(rows[0])
    const memberships = await this.query('SELECT ORGANIZATION_ID FROM FR_ORG_MEMBERSHIPS WHERE USER_ID = :userId AND STATUS = \'ACTIVE\'', { userId: user.id })
    user.orgIds = memberships.map((row) => textValue(row, 'ORGANIZATION_ID'))
    return user
  }

  async listReviewerScope(userId: string): Promise<ReviewerScopeEntry[]> {
    const rows = await this.query('SELECT SCOPE_TYPE, FARM_ID, EQUIPMENT_ID, PORTFOLIO_ORG_ID FROM FR_SOMPO_ASSIGNMENTS WHERE REVIEWER_USER_ID = :userId AND STATUS = \'ACTIVE\'', { userId })
    return rows.map((row) => ({ scopeType: textValue(row, 'SCOPE_TYPE') as ReviewerScopeEntry['scopeType'], farmId: nullableText(row, 'FARM_ID'), equipmentId: nullableText(row, 'EQUIPMENT_ID'), portfolioOrgId: nullableText(row, 'PORTFOLIO_ORG_ID') }))
  }

  /** Escopo explícito do operador de campo (FR_FIELD_ASSIGNMENTS ativas). */
  async listFieldAssignments(operatorId: string): Promise<Array<{ farmId: string | null; equipmentId: string | null }>> {
    const rows = await this.query(
      `SELECT FARM_ID, EQUIPMENT_ID FROM FR_FIELD_ASSIGNMENTS WHERE OPERATOR_USER_ID = :operatorId AND STATUS = 'ACTIVE'`,
      { operatorId },
    )
    return rows.map((row) => ({ farmId: nullableText(row, 'FARM_ID'), equipmentId: nullableText(row, 'EQUIPMENT_ID') }))
  }

  async listFarmIdsByOrganizations(orgIds: string[], includeInactive = false): Promise<string[]> {
    if (orgIds.length === 0) return []
    const list = bindList('org', orgIds)
    const rows = await this.query(`SELECT ID FROM FR_FARMS WHERE ORGANIZATION_ID IN (${list.sql}) ${includeInactive ? '' : 'AND ACTIVE = 1'}`, list.binds)
    return rows.map((row) => textValue(row, 'ID'))
  }

  async listAllFarmIds(): Promise<string[]> {
    const rows = await this.query('SELECT ID FROM FR_FARMS')
    return rows.map((row) => textValue(row, 'ID'))
  }

  async listFarms(options: { farmIds?: string[]; page: number; pageSize: number; includeInactive?: boolean }): Promise<{ rows: OracleFarmRow[]; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (!options.includeInactive) predicates.push('ACTIVE = 1')
    if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds); predicates.push(`ID IN (${list.sql})`); Object.assign(binds, list.binds)
    }
    binds.offset = (options.page - 1) * options.pageSize; binds.pageSize = options.pageSize
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    const rows = await this.query(`SELECT * FROM FR_FARMS ${where} ORDER BY CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`, binds)
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_FARMS ${where}`, countBinds)
    return { rows: rows.map(mapFarm), total: numberValue(count[0], 'CNT') }
  }

  async listEquipment(options: { farmIds?: string[]; farmId?: string; status?: string; q?: string; userId?: string; page: number; pageSize: number }): Promise<{ rows: Array<{ equipment: OracleEquipmentRow; myInspectionCount: number; latestLateralEvidenceId: string | null }>; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds); predicates.push(`CURRENT_FARM_ID IN (${list.sql})`); Object.assign(binds, list.binds)
    }
    if (options.farmId) { predicates.push('CURRENT_FARM_ID = :farmId'); binds.farmId = options.farmId }
    if (options.status) { predicates.push('STATUS = :status'); binds.status = options.status }
    if (options.q) { predicates.push('(UPPER(MAKE) LIKE UPPER(:q) OR UPPER(MODEL) LIKE UPPER(:q) OR UPPER(SERIAL_NUMBER) LIKE UPPER(:q))'); binds.q = `%${options.q}%` }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize; binds.pageSize = options.pageSize
    const userCount = options.userId ? '(SELECT COUNT(*) FROM FR_INSPECTIONS mi WHERE mi.EQUIPMENT_ID = e.ID AND mi.OPERATOR_ID = :userId)' : '0'
    if (options.userId) binds.userId = options.userId
    const rows = await this.query(`SELECT e.*, ${userCount} AS MY_INSPECTION_COUNT FROM FR_EQUIPMENT e ${where} ORDER BY e.CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`, binds)
    // Uma query extra para a página inteira (nada de N+1): capa LATERAL_VIEW do ativo.
    const latestLateral = await this.listLatestLateralEvidenceIds(rows.map((row) => textValue(row, 'ID')))
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize; delete countBinds.userId
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT ${where}`, countBinds)
    return {
      rows: rows.map((row) => ({
        equipment: mapEquipment(row),
        myInspectionCount: numberValue(row, 'MY_INSPECTION_COUNT'),
        latestLateralEvidenceId: latestLateral.get(textValue(row, 'ID')) ?? null,
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  /** Equipamentos por ids (batch de perfil) — uma query IN, sem loop de getEquipment. */
  async listEquipmentByIds(ids: string[]): Promise<OracleEquipmentRow[]> {
    if (ids.length === 0) return []
    const list = bindList('id', ids)
    const rows = await this.query(`SELECT * FROM FR_EQUIPMENT WHERE ID IN (${list.sql})`, list.binds)
    return rows.map(mapEquipment)
  }

  /** Selos por ids (batch de perfil) — uma query IN. */
  async listSealsByIds(ids: string[]): Promise<OracleSealRow[]> {
    if (ids.length === 0) return []
    const list = bindList('id', ids)
    const rows = await this.query(`SELECT * FROM FR_SEALS WHERE ID IN (${list.sql})`, list.binds, ['SEAL_SIGNATURE'])
    return rows.map(mapSeal)
  }

  /**
   * Evidência LATERAL_VIEW mais recente por equipamento (uma query com window function).
   * `ROW_NUMBER` particiona por equipamento e ordena por OCCURRED_AT da vistoria; só a
   * linha RN=1 de cada ativo volta. Evidência vinculada (INSPECTION_ID NOT NULL) apenas.
   */
  async listLatestLateralEvidenceIds(equipmentIds: string[]): Promise<Map<string, string>> {
    if (equipmentIds.length === 0) return new Map()
    const list = bindList('equipment', equipmentIds)
    const rows = await this.query(
      `SELECT EQUIPMENT_ID, EVIDENCE_ID FROM (
         SELECT i.EQUIPMENT_ID AS EQUIPMENT_ID, ea.ID AS EVIDENCE_ID,
                ROW_NUMBER() OVER (PARTITION BY i.EQUIPMENT_ID ORDER BY i.OCCURRED_AT DESC) AS RN
         FROM FR_INSPECTIONS i
         INNER JOIN FR_EVIDENCE_ASSETS ea ON ea.INSPECTION_ID = i.ID
         WHERE i.EQUIPMENT_ID IN (${list.sql}) AND ea.SLOT = 'LATERAL_VIEW' AND ea.INSPECTION_ID IS NOT NULL
       ) WHERE RN = 1`,
      list.binds,
    )
    return new Map(rows.map((row) => [textValue(row, 'EQUIPMENT_ID'), textValue(row, 'EVIDENCE_ID')]))
  }

  async getEquipment(id: string): Promise<OracleEquipmentRow | null> {
    const rows = await this.query('SELECT * FROM FR_EQUIPMENT WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    return rows[0] ? mapEquipment(rows[0]) : null
  }

  async getFarm(id: string): Promise<OracleFarmRow | null> {
    const rows = await this.query('SELECT * FROM FR_FARMS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    return rows[0] ? mapFarm(rows[0]) : null
  }

  // ---------------------------------------------------------------------------
  // Operação de campo (S3/S4)
  // ---------------------------------------------------------------------------

  /** Lista operações paginada, com join leve de equipamento (make/model/serial) e fazenda. */
  async listOperations(options: { farmIds?: string[]; farmId?: string; operatorId?: string; equipmentId?: string; status?: string; page: number; pageSize: number }): Promise<{ rows: OracleOperationListItem[]; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    // Escopo: fazenda OU operador (FIELD_OPERATOR enxerga operações das quais é operador,
    // mesmo se a fazenda atual saiu do farmIds — mesmo modelo do detalhe).
    if (options.farmIds && options.operatorId) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds)
      predicates.push(`(o.FARM_ID IN (${list.sql}) OR o.OPERATOR_ID = :operatorId)`)
      Object.assign(binds, list.binds); binds.operatorId = options.operatorId
    } else if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds); predicates.push(`o.FARM_ID IN (${list.sql})`); Object.assign(binds, list.binds)
    } else if (options.operatorId) {
      predicates.push('o.OPERATOR_ID = :operatorId'); binds.operatorId = options.operatorId
    }
    if (options.farmId) { predicates.push('o.FARM_ID = :farmId'); binds.farmId = options.farmId }
    if (options.equipmentId) { predicates.push('o.EQUIPMENT_ID = :equipmentId'); binds.equipmentId = options.equipmentId }
    if (options.status) { predicates.push('o.STATUS = :status'); binds.status = options.status }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize; binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT o.*, e.ID AS E_ID, e.MAKE AS E_MAKE, e.MODEL AS E_MODEL, e.SERIAL_NUMBER AS E_SERIAL_NUMBER,
              f.ID AS F_ID, f.NAME AS F_NAME
       FROM FR_OPERATIONS o
       LEFT JOIN FR_EQUIPMENT e ON e.ID = o.EQUIPMENT_ID
       LEFT JOIN FR_FARMS f ON f.ID = o.FARM_ID
       ${where} ORDER BY o.CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_OPERATIONS o ${where}`, countBinds)
    return {
      rows: rows.map((row) => ({
        operation: mapOperation(row),
        equipment: row['E_ID'] != null ? { id: textValue(row, 'E_ID'), make: textValue(row, 'E_MAKE'), model: textValue(row, 'E_MODEL'), serialNumber: textValue(row, 'E_SERIAL_NUMBER') } : null,
        farm: row['F_ID'] != null ? { id: textValue(row, 'F_ID'), name: textValue(row, 'F_NAME') } : null,
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  /** Operação por id + equipamento/fazenda (detalhe). */
  async getOperation(id: string): Promise<{ operation: OracleOperationRow; equipment: OracleEquipmentRow | null; farm: OracleFarmRow | null } | null> {
    const rows = await this.query('SELECT * FROM FR_OPERATIONS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    if (rows.length === 0) return null
    const operation = mapOperation(rows[0])
    const [equipment, farm] = await Promise.all([
      operation.equipmentId ? this.getEquipment(operation.equipmentId) : Promise.resolve(null),
      operation.farmId ? this.getFarm(operation.farmId) : Promise.resolve(null),
    ])
    return { operation, equipment, farm }
  }

  /** Operação vinculada a uma vistoria de abertura (ou null). Guarda de duplicidade. */
  async getOperationByOpeningInspectionId(openingInspectionId: string): Promise<OracleOperationRow | null> {
    const rows = await this.query(
      'SELECT * FROM FR_OPERATIONS WHERE OPENING_INSPECTION_ID = :openingInspectionId FETCH FIRST 1 ROWS ONLY',
      { openingInspectionId },
    )
    return rows[0] ? mapOperation(rows[0]) : null
  }

  /** Ledger de eventos da operação, em ordem cronológica. */
  async listOperationEvents(operationId: string): Promise<OracleOperationEventRow[]> {
    const rows = await this.query(
      `SELECT ID, OPERATION_ID, EVENT_TYPE, OCCURRED_AT, REQUEST_ID, CREATED_AT
       FROM FR_OPERATION_EVENTS WHERE OPERATION_ID = :operationId ORDER BY OCCURRED_AT ASC, ID ASC`,
      { operationId },
    )
    return rows.map(mapOperationEvent)
  }

  /** Lista leituras de horímetro paginada (filtros opcionais de equipamento/operação/operador). */
  async listMeterReadings(options: { equipmentId?: string; operationId?: string; operatorId?: string; farmIds?: string[]; page: number; pageSize: number }): Promise<{ rows: OracleMeterReadingRow[]; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    // Escopo: fazenda do equipamento OU operador (mesmo modelo OR do detalhe da operação).
    if (options.farmIds && options.operatorId) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds)
      predicates.push(`(EXISTS (SELECT 1 FROM FR_EQUIPMENT e WHERE e.ID = m.EQUIPMENT_ID AND e.CURRENT_FARM_ID IN (${list.sql})) OR m.OPERATOR_ID = :operatorId)`)
      Object.assign(binds, list.binds); binds.operatorId = options.operatorId
    } else if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds)
      predicates.push(`EXISTS (SELECT 1 FROM FR_EQUIPMENT e WHERE e.ID = m.EQUIPMENT_ID AND e.CURRENT_FARM_ID IN (${list.sql}))`)
      Object.assign(binds, list.binds)
    } else if (options.operatorId) {
      predicates.push('m.OPERATOR_ID = :operatorId'); binds.operatorId = options.operatorId
    }
    if (options.equipmentId) { predicates.push('m.EQUIPMENT_ID = :equipmentId'); binds.equipmentId = options.equipmentId }
    if (options.operationId) { predicates.push('m.OPERATION_ID = :operationId'); binds.operationId = options.operationId }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize; binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT m.* FROM FR_METER_READINGS m ${where} ORDER BY m.CAPTURED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_METER_READINGS m ${where}`, countBinds)
    return { rows: rows.map(mapMeterReading), total: numberValue(count[0], 'CNT') }
  }

  /** Leitura por id. */
  async getMeterReading(id: string): Promise<OracleMeterReadingRow | null> {
    const rows = await this.query('SELECT * FROM FR_METER_READINGS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    return rows[0] ? mapMeterReading(rows[0]) : null
  }

  /** Alerta operacional por id. */
  async getAlert(id: string): Promise<OracleAlertRow | null> {
    const rows = await this.query('SELECT * FROM FR_OPERATIONAL_ALERTS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    return rows[0] ? mapAlert(rows[0]) : null
  }

  /** Lista alertas paginada, escopada por fazenda/equipamento/operação/status. */
  async listAlerts(options: { farmIds?: string[]; farmId?: string; equipmentId?: string; operationId?: string; status?: string; page: number; pageSize: number }): Promise<{ rows: OracleAlertRow[]; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds); predicates.push(`a.FARM_ID IN (${list.sql})`); Object.assign(binds, list.binds)
    }
    if (options.farmId) { predicates.push('a.FARM_ID = :farmId'); binds.farmId = options.farmId }
    if (options.equipmentId) { predicates.push('a.EQUIPMENT_ID = :equipmentId'); binds.equipmentId = options.equipmentId }
    if (options.operationId) { predicates.push('a.OPERATION_ID = :operationId'); binds.operationId = options.operationId }
    if (options.status) { predicates.push('a.STATUS = :status'); binds.status = options.status }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize; binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT a.* FROM FR_OPERATIONAL_ALERTS a ${where} ORDER BY a.OCCURRED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_OPERATIONAL_ALERTS a ${where}`, countBinds)
    return { rows: rows.map(mapAlert), total: numberValue(count[0], 'CNT') }
  }

  /** Crosswalks vigentes do equipamento (CONFIRMED na janela). */
  async listCrosswalks(options: { equipmentId?: string; status?: string }): Promise<Array<{ id: string; telemetryFrotaId: string; status: string; validUntil: Date | null }>> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.equipmentId) { predicates.push('EQUIPMENT_ID = :equipmentId'); binds.equipmentId = options.equipmentId }
    if (options.status) { predicates.push('STATUS = :status'); binds.status = options.status }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    const rows = await this.query(
      `SELECT ID, TELEMETRY_FROTA_ID, STATUS, VALID_UNTIL FROM FR_EQUIPMENT_CROSSWALK ${where} ORDER BY VALID_FROM DESC`,
      binds,
    )
    return rows.map((row) => ({
      id: textValue(row, 'ID'),
      telemetryFrotaId: textValue(row, 'TELEMETRY_FROTA_ID'),
      status: textValue(row, 'STATUS'),
      validUntil: nullableDate(row, 'VALID_UNTIL'),
    }))
  }

  /** Cerca vigente (ACTIVE) da fazenda, com polígono parseado. */
  async getActiveGeofence(farmId: string): Promise<{ id: string; version: number; polygon: unknown; origin: string } | null> {
    const rows = await this.query(
      `SELECT ID, VERSION, POLYGON_JSON, ORIGIN FROM FR_GEOFENCES WHERE FARM_ID = :farmId AND ACTIVE = 1 ORDER BY VERSION DESC FETCH FIRST 1 ROWS ONLY`,
      { farmId },
      ['POLYGON_JSON'],
    )
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'),
      version: numberValue(rows[0], 'VERSION'),
      polygon: jsonValue(rows[0], 'POLYGON_JSON'),
      origin: textValue(rows[0], 'ORIGIN'),
    }
  }

  /** Versões de cerca da fazenda. */
  async listGeofences(farmId: string): Promise<Array<{ id: string; version: number; origin: string; active: boolean; validFrom: Date }>> {
    const rows = await this.query(
      `SELECT ID, VERSION, ORIGIN, ACTIVE, VALID_FROM FROM FR_GEOFENCES WHERE FARM_ID = :farmId ORDER BY VERSION DESC`,
      { farmId },
    )
    return rows.map((row) => ({
      id: textValue(row, 'ID'),
      version: numberValue(row, 'VERSION'),
      origin: textValue(row, 'ORIGIN'),
      active: booleanValue(row, 'ACTIVE'),
      validFrom: dateValue(row, 'VALID_FROM'),
    }))
  }

  /**
   * Versão da cerca ACTIVE por fazenda, em UMA query para os ids da página (sem N+1).
   * Retorna só as fazendas que têm cerca ativa; ausência = sem cerca.
   */
  async listActiveGeofenceVersions(farmIds: string[]): Promise<Map<string, number>> {
    if (farmIds.length === 0) return new Map()
    const list = bindList('farm', farmIds)
    const rows = await this.query(
      `SELECT FARM_ID, VERSION FROM FR_GEOFENCES WHERE ACTIVE = 1 AND FARM_ID IN (${list.sql})`,
      list.binds,
    )
    const versions = new Map<string, number>()
    for (const row of rows) {
      const farmId = textValue(row, 'FARM_ID')
      const version = numberValue(row, 'VERSION')
      const current = versions.get(farmId)
      if (current == null || version > current) versions.set(farmId, version)
    }
    return versions
  }
  /** Snapshot de clima mais recente da fazenda. */
  async getLatestWeatherSnapshot(farmId: string): Promise<{ tempC: number | null; precipitationMm: number | null; windGustKmh: number | null; riskLevel: string; fetchedAt: Date } | null> {
    const rows = await this.query(
      `SELECT TEMP_C, PRECIPITATION_MM, WIND_GUST_KMH, RISK_LEVEL, FETCHED_AT FROM FR_WEATHER_SNAPSHOTS
       WHERE FARM_ID = :farmId ORDER BY FETCHED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { farmId },
    )
    if (rows.length === 0) return null
    return {
      tempC: nullableNumber(rows[0], 'TEMP_C'),
      precipitationMm: nullableNumber(rows[0], 'PRECIPITATION_MM'),
      windGustKmh: nullableNumber(rows[0], 'WIND_GUST_KMH'),
      riskLevel: textValue(rows[0], 'RISK_LEVEL'),
      fetchedAt: dateValue(rows[0], 'FETCHED_AT'),
    }
  }

  /** Snapshot hídrico mais recente da fazenda. */
  async getLatestHydricSnapshot(farmId: string): Promise<{ riverDischarge: number | null; floodRisk: string; riskLevel: string; fetchedAt: Date } | null> {
    const rows = await this.query(
      `SELECT RIVER_DISCHARGE, FLOOD_RISK, RISK_LEVEL, FETCHED_AT FROM FR_HYDRIC_SNAPSHOTS
       WHERE FARM_ID = :farmId ORDER BY FETCHED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { farmId },
    )
    if (rows.length === 0) return null
    return {
      riverDischarge: nullableNumber(rows[0], 'RIVER_DISCHARGE'),
      floodRisk: textValue(rows[0], 'FLOOD_RISK'),
      riskLevel: textValue(rows[0], 'RISK_LEVEL'),
      fetchedAt: dateValue(rows[0], 'FETCHED_AT'),
    }
  }

  /** Última leitura de horímetro do equipamento (por CAPTURED_AT). */
  async getLatestMeterReading(equipmentId: string): Promise<{ valueHours: number; capturedAt: Date } | null> {
    const rows = await this.query(
      `SELECT VALUE_HOURS, CAPTURED_AT FROM FR_METER_READINGS
       WHERE EQUIPMENT_ID = :equipmentId ORDER BY CAPTURED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { equipmentId },
    )
    if (rows.length === 0) return null
    return { valueHours: numberValue(rows[0], 'VALUE_HOURS'), capturedAt: dateValue(rows[0], 'CAPTURED_AT') }
  }

  async countOperatorInspections(equipmentId: string, operatorId: string): Promise<number> {
    const rows = await this.query('SELECT COUNT(*) AS CNT FROM FR_INSPECTIONS WHERE EQUIPMENT_ID = :equipmentId AND OPERATOR_ID = :operatorId', { equipmentId, operatorId })
    return numberValue(rows[0], 'CNT')
  }

  async listInspections(options: { farmIds?: string[]; farmId?: string; operatorId?: string; equipmentId?: string; operationMode?: string; status?: string; from?: Date; to?: Date; page?: number; pageSize?: number; includeTotal?: boolean }): Promise<{ rows: OracleInspectionRow[]; total?: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.farmIds) {
      if (options.farmIds.length === 0) return { rows: [], total: 0 }
      const list = bindList('farm', options.farmIds); predicates.push(`FARM_ID IN (${list.sql})`); Object.assign(binds, list.binds)
    }
    if (options.operatorId) { predicates.push('OPERATOR_ID = :operatorId'); binds.operatorId = options.operatorId }
    if (options.farmId) { predicates.push('FARM_ID = :farmId'); binds.farmId = options.farmId }
    if (options.equipmentId) { predicates.push('EQUIPMENT_ID = :equipmentId'); binds.equipmentId = options.equipmentId }
    if (options.operationMode) { predicates.push('OPERATION_MODE = :operationMode'); binds.operationMode = options.operationMode }
    if (options.status) { predicates.push('STATUS = :status'); binds.status = options.status }
    if (options.from) { predicates.push('OCCURRED_AT >= :fromAt'); binds.fromAt = options.from }
    if (options.to) { predicates.push('OCCURRED_AT <= :toAt'); binds.toAt = options.to }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    const page = options.page ?? 1; const pageSize = options.pageSize ?? 1000
    binds.offset = (page - 1) * pageSize; binds.pageSize = pageSize
    const rows = await this.query(`SELECT ${INSPECTION_COLUMNS.join(', ')} FROM FR_INSPECTIONS ${where} ORDER BY OCCURRED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`, binds, ['SIDECAR_JSON', 'CONTEXT_JSON'])
    if (options.includeTotal === false) return { rows: rows.map(mapInspection) }
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_INSPECTIONS ${where}`, countBinds)
    return { rows: rows.map(mapInspection), total: numberValue(count[0], 'CNT') }
  }

  async getInspection(id: string): Promise<OracleInspectionRow | null> {
    const rows = await this.query(`SELECT ${INSPECTION_COLUMNS.join(', ')} FROM FR_INSPECTIONS WHERE ID = :id FETCH FIRST 1 ROWS ONLY`, { id }, ['SIDECAR_JSON', 'CONTEXT_JSON'])
    return rows[0] ? mapInspection(rows[0]) : null
  }

  async getInspectionFull(id: string): Promise<OracleInspectionFull | null> {
    const inspection = await this.getInspection(id)
    if (!inspection) return null
    const evidenceRows = await this.query('SELECT * FROM FR_EVIDENCE_ASSETS WHERE INSPECTION_ID = :inspectionId ORDER BY CREATED_AT', { inspectionId: id }, ['EXIF_DECLARED'])
    const checklistRows = await this.query('SELECT ITEM_CODE, PASSED FROM FR_INSPECTION_CHECKLIST WHERE INSPECTION_ID = :inspectionId ORDER BY ID', { inspectionId: id })
    const scoreRows = await this.query(`SELECT ${SCORE_COLUMNS.join(', ')} FROM FR_SCORE_SNAPSHOTS WHERE INSPECTION_ID = :inspectionId FETCH FIRST 1 ROWS ONLY`, { inspectionId: id }, JSON_COLUMNS)
    const scoreSnapshot = scoreRows[0] ? mapScore(scoreRows[0]) : null
    const geminiRows = scoreSnapshot
      ? await this.query('SELECT * FROM FR_GEMINI_ANALYSES WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id: scoreSnapshot.geminiAnalysisId }, JSON_COLUMNS)
      : []
    return { inspection, evidence: evidenceRows.map(mapEvidence), checklist: checklistRows.map((row) => ({ itemCode: textValue(row, 'ITEM_CODE'), passed: booleanValue(row, 'PASSED') })), geminiAnalysis: geminiRows[0] ? mapGemini(geminiRows[0]) : null, scoreSnapshot }
  }

  async getEvidence(id: string): Promise<OracleEvidenceRow | null> {
    const rows = await this.query('SELECT * FROM FR_EVIDENCE_ASSETS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id }, ['EXIF_DECLARED'])
    return rows[0] ? mapEvidence(rows[0]) : null
  }

  /** Evidência LATERAL_VIEW mais recente do ativo — capa pública do dossiê (B-1). */
  async getLatestLateralEvidence(equipmentId: string): Promise<OracleEvidenceRow | null> {
    const rows = await this.query(
      `SELECT ea.* FROM FR_EVIDENCE_ASSETS ea
       INNER JOIN FR_INSPECTIONS i ON i.ID = ea.INSPECTION_ID
       WHERE i.EQUIPMENT_ID = :equipmentId AND ea.SLOT = 'LATERAL_VIEW'
       ORDER BY ea.CREATED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { equipmentId },
      ['EXIF_DECLARED'],
    )
    return rows[0] ? mapEvidence(rows[0]) : null
  }

  /** Evidência por upload_id (confirm/replay) — FR_EVIDENCE_ASSETS.UPLOAD_ID é UNIQUE. */
  async getEvidenceByUploadId(uploadId: string): Promise<OracleEvidenceRow | null> {
    const rows = await this.query('SELECT * FROM FR_EVIDENCE_ASSETS WHERE UPLOAD_ID = :uploadId FETCH FIRST 1 ROWS ONLY', { uploadId }, ['EXIF_DECLARED'])
    return rows[0] ? mapEvidence(rows[0]) : null
  }

  /** Registro de idempotência (sign-upload/confirm) — inclui o response_body desserializado. */
  async getIdempotencyRecord(keyHash: string, resourceType: string): Promise<{
    status: string
    requestHash: string
    responseStatus: number | null
    responseBody: unknown
  } | null> {
    const rows = await this.query(
      `SELECT KEY_HASH, REQUEST_HASH, STATUS, RESPONSE_STATUS, RESPONSE_BODY
       FROM FR_IDEMPOTENCY_KEYS WHERE KEY_HASH = :keyHash AND RESOURCE_TYPE = :resourceType FETCH FIRST 1 ROWS ONLY`,
      { keyHash, resourceType },
      ['RESPONSE_BODY'],
    )
    if (rows.length === 0) return null
    return {
      status: textValue(rows[0], 'STATUS'),
      requestHash: textValue(rows[0], 'REQUEST_HASH'),
      responseStatus: nullableNumber(rows[0], 'RESPONSE_STATUS'),
      responseBody: jsonValue(rows[0], 'RESPONSE_BODY'),
    }
  }

  async loadEvidenceBatch(ids: string[]): Promise<OracleEvidenceRow[]> {
    if (ids.length === 0) return []
    const list = bindList('id', ids)
    const rows = await this.query(`SELECT * FROM FR_EVIDENCE_ASSETS WHERE ID IN (${list.sql})`, list.binds, ['EXIF_DECLARED'])
    return rows.map(mapEvidence)
  }

  /** Catálogo de checklist ativo — validação do payload e flags críticas. */
  async listChecklistCatalog(): Promise<Array<{ itemCode: string; labelPt: string; isCriticalFailure: boolean }>> {
    const rows = await this.query('SELECT ITEM_CODE, LABEL_PT, IS_CRITICAL_FAILURE FROM FR_CHECKLIST_CATALOG WHERE ACTIVE = 1')
    return rows.map((row) => ({
      itemCode: textValue(row, 'ITEM_CODE'),
      labelPt: textValue(row, 'LABEL_PT'),
      isCriticalFailure: booleanValue(row, 'IS_CRITICAL_FAILURE'),
    }))
  }

  /** Resumo do checklist por vistoria (códigos passados/falhos + falhas críticas). */
  async getChecklistSummaries(
    inspectionIds: string[],
  ): Promise<Map<string, { passedCodes: string[]; failedCodes: string[]; criticalFailuresCount: number }>> {
    if (inspectionIds.length === 0) return new Map()
    const list = bindList('inspection', inspectionIds)
    const rows = await this.query(
      `SELECT c.INSPECTION_ID, c.ITEM_CODE, c.PASSED, catalog.IS_CRITICAL_FAILURE
       FROM FR_INSPECTION_CHECKLIST c
       INNER JOIN FR_CHECKLIST_CATALOG catalog ON catalog.ITEM_CODE = c.ITEM_CODE
       WHERE c.INSPECTION_ID IN (${list.sql})`,
      list.binds,
    )
    const map = new Map<string, { passedCodes: string[]; failedCodes: string[]; criticalFailuresCount: number }>()
    for (const row of rows) {
      const id = textValue(row, 'INSPECTION_ID')
      const entry = map.get(id) ?? { passedCodes: [], failedCodes: [], criticalFailuresCount: 0 }
      const passed = booleanValue(row, 'PASSED')
      const isCritical = booleanValue(row, 'IS_CRITICAL_FAILURE')
      const itemCode = textValue(row, 'ITEM_CODE')
      if (passed) entry.passedCodes.push(itemCode)
      else {
        entry.failedCodes.push(itemCode)
        if (isCritical) entry.criticalFailuresCount += 1
      }
      map.set(id, entry)
    }
    return map
  }

  /**
   * Dados para o recompute do perfil (janela terminal + pendência mais recente).
   * Equivalente Oracle de `buildProfileWindowInput` do pipeline Postgres.
   */
  async listProfileWindowData(equipmentId: string): Promise<{
    terminal: Array<{
      inspection: OracleInspectionRow
      snapshot: OracleScoreSnapshotRow
      checklist: { passedCodes: string[]; failedCodes: string[]; criticalFailuresCount: number } | null
    }>
    latestPendingReview: OracleInspectionRow | null
  }> {
    const terminal = await this.listTerminalInspections(equipmentId, 10000)
    const checklistMap = await this.getChecklistSummaries(terminal.map((t) => t.inspection.id))
    const pendingRows = await this.query(
      `SELECT ${INSPECTION_COLUMNS.join(', ')} FROM FR_INSPECTIONS
       WHERE EQUIPMENT_ID = :equipmentId AND STATUS = 'PENDING_REVIEW' ORDER BY OCCURRED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { equipmentId },
      ['SIDECAR_JSON', 'CONTEXT_JSON'],
    )
    return {
      terminal: terminal.map((t) => ({ ...t, checklist: checklistMap.get(t.inspection.id) ?? null })),
      latestPendingReview: pendingRows[0] ? mapInspection(pendingRows[0]) : null,
    }
  }

  async getInspectionByClientRequestId(clientRequestId: string): Promise<OracleInspectionRow | null> {
    const rows = await this.query(
      `SELECT ${INSPECTION_COLUMNS.join(', ')} FROM FR_INSPECTIONS WHERE CLIENT_REQUEST_ID = :clientRequestId FETCH FIRST 1 ROWS ONLY`,
      { clientRequestId },
      ['SIDECAR_JSON', 'CONTEXT_JSON'],
    )
    return rows[0] ? mapInspection(rows[0]) : null
  }

  /** Decisão do revisor por vistoria (UNIQUE inspection) — usada em replay/conflito. */
  async getReviewerDecisionByInspection(inspectionId: string): Promise<{
    id: string
    decision: string
    comments: string
    evidenceReviewed: unknown
    decidedAt: Date
  } | null> {
    const rows = await this.query(
      `SELECT ID, DECISION, COMMENTS, EVIDENCE_REVIEWED, DECIDED_AT FROM FR_REVIEWER_DECISIONS WHERE INSPECTION_ID = :inspectionId FETCH FIRST 1 ROWS ONLY`,
      { inspectionId },
      ['EVIDENCE_REVIEWED'],
    )
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'),
      decision: textValue(rows[0], 'DECISION'),
      comments: textValue(rows[0], 'COMMENTS'),
      evidenceReviewed: jsonValue(rows[0], 'EVIDENCE_REVIEWED'),
      decidedAt: dateValue(rows[0], 'DECIDED_AT'),
    }
  }

  /** Leitura do score snapshot por vistoria (emissão de selo / paridade). */
  async getScoreSnapshotByInspection(inspectionId: string): Promise<OracleScoreSnapshotRow | null> {
    const rows = await this.query(
      `SELECT ${SCORE_COLUMNS.join(', ')} FROM FR_SCORE_SNAPSHOTS WHERE INSPECTION_ID = :inspectionId FETCH FIRST 1 ROWS ONLY`,
      { inspectionId },
      JSON_COLUMNS,
    )
    return rows[0] ? mapScore(rows[0]) : null
  }

  async getInspectionFarmId(id: string): Promise<string | null> {
    const rows = await this.query('SELECT FARM_ID FROM FR_INSPECTIONS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    return rows[0] ? nullableText(rows[0], 'FARM_ID') : null
  }

  /** Fazenda por vistoria em lote (checagem de escopo do revisor no batch de signed-urls). */
  async getInspectionFarmIds(inspectionIds: string[]): Promise<Map<string, string>> {
    if (inspectionIds.length === 0) return new Map()
    const list = bindList('inspection', inspectionIds)
    const rows = await this.query(`SELECT ID, FARM_ID FROM FR_INSPECTIONS WHERE ID IN (${list.sql})`, list.binds)
    const map = new Map<string, string>()
    for (const row of rows) {
      const farmId = nullableText(row, 'FARM_ID')
      if (farmId != null) map.set(textValue(row, 'ID'), farmId)
    }
    return map
  }

  async getChecklist(ids: string[]): Promise<Map<string, { criticalFailuresCount: number }>> {
    if (ids.length === 0) return new Map()
    const list = bindList('inspection', ids)
    const rows = await this.query(`SELECT c.INSPECTION_ID, COUNT(*) AS CRITICAL_FAILURES_COUNT FROM FR_INSPECTION_CHECKLIST c INNER JOIN FR_CHECKLIST_CATALOG catalog ON catalog.ITEM_CODE = c.ITEM_CODE WHERE c.INSPECTION_ID IN (${list.sql}) AND catalog.IS_CRITICAL_FAILURE = 1 AND c.PASSED = 0 GROUP BY c.INSPECTION_ID`, list.binds)
    return new Map(rows.map((row) => [textValue(row, 'INSPECTION_ID'), { criticalFailuresCount: numberValue(row, 'CRITICAL_FAILURES_COUNT') }]))
  }

  async listScoredInspections(options: { farmIds?: string[]; farmId?: string; equipmentId?: string; operationMode?: string; riskRange?: [number, number]; q?: string; from?: Date; to?: Date }): Promise<OracleScoredInspection[]> {
    const base = await this.listInspections({
      farmIds: options.farmIds,
      farmId: options.farmId,
      equipmentId: options.equipmentId,
      operationMode: options.operationMode,
      from: options.from,
      to: options.to,
      page: 1,
      pageSize: 10000,
      includeTotal: false,
    })
    let inspections = base.rows
    if (inspections.length === 0) return []
    const inspectionList = bindList('inspection', inspections.map((row) => row.id))
    const scores = await this.query(`SELECT ${SCORE_COLUMNS.join(', ')} FROM FR_SCORE_SNAPSHOTS WHERE INSPECTION_ID IN (${inspectionList.sql})`, inspectionList.binds, JSON_COLUMNS)
    const scoreMap = new Map(scores.map((row) => [textValue(row, 'INSPECTION_ID'), mapScore(row)]))
    const selected = inspections.filter((row) => {
      const score = scoreMap.get(row.id)
      return Boolean(score) && (!options.riskRange || (score!.riskScore >= options.riskRange[0] && score!.riskScore <= options.riskRange[1]))
    })
    const equipmentIds = [...new Set(selected.map((row) => row.equipmentId))]
    const farmIds = [...new Set(selected.map((row) => row.farmId))]
    const equipmentList = bindList('equipment', equipmentIds); const farmList = bindList('farm', farmIds)
    const [equipmentRows, farmRows] = await Promise.all([
      this.query('SELECT * FROM FR_EQUIPMENT WHERE ID IN (' + equipmentList.sql + ')', equipmentList.binds),
      this.query('SELECT * FROM FR_FARMS WHERE ID IN (' + farmList.sql + ')', farmList.binds),
    ])
    const equipmentMap = new Map(equipmentRows.map((row) => [textValue(row, 'ID'), mapEquipment(row)]))
    const farmMap = new Map(farmRows.map((row) => [textValue(row, 'ID'), mapFarm(row)]))
    const profileIds = [...new Set([...equipmentMap.values()].map((row) => row.currentProfileId).filter((id): id is string => Boolean(id)))]
    const profiles = profileIds.length > 0 ? await this.query('SELECT * FROM FR_EQUIPMENT_PROFILES WHERE ID IN (' + bindList('profile', profileIds).sql + ')', bindList('profile', profileIds).binds, JSON_COLUMNS) : []
    const profileMap = new Map(profiles.map((row) => [textValue(row, 'ID'), mapProfile(row)]))
    const activeSeals = equipmentIds.length > 0 ? await this.query(`SELECT * FROM FR_SEALS WHERE STATUS = 'ACTIVE' AND EQUIPMENT_ID IN (${equipmentList.sql})`, equipmentList.binds, ['SEAL_SIGNATURE']) : []
    const sealMap = new Map(activeSeals.map((row) => [textValue(row, 'EQUIPMENT_ID'), mapSeal(row)]))
    return selected.flatMap((inspection) => {
      const score = scoreMap.get(inspection.id); const equipment = equipmentMap.get(inspection.equipmentId); const farm = farmMap.get(inspection.farmId)
      if (!score || !equipment || !farm) return []
      if (options.q && ![equipment.make, equipment.model, equipment.serialNumber].some((field) => field.toUpperCase().includes(options.q!.toUpperCase()))) return []
      return [{ inspection, snapshot: score, equipment, farm, profile: equipment.currentProfileId ? profileMap.get(equipment.currentProfileId) ?? null : null, activeSeal: sealMap.get(equipment.id) ?? null }]
    })
  }

  async listProfiles(equipmentId: string): Promise<OracleProfileRow[]> {
    const rows = await this.query('SELECT * FROM FR_EQUIPMENT_PROFILES WHERE EQUIPMENT_ID = :equipmentId ORDER BY CREATED_AT DESC', { equipmentId }, JSON_COLUMNS)
    return rows.map(mapProfile)
  }

  async listProfilesByIds(profileIds: string[]): Promise<OracleProfileRow[]> {
    if (profileIds.length === 0) return []
    const list = bindList('profile', profileIds)
    const rows = await this.query(`SELECT * FROM FR_EQUIPMENT_PROFILES WHERE ID IN (${list.sql})`, list.binds, JSON_COLUMNS)
    return rows.map(mapProfile)
  }

  async getProfile(id: string): Promise<OracleProfileRow | null> {
    const rows = await this.query('SELECT * FROM FR_EQUIPMENT_PROFILES WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id }, JSON_COLUMNS)
    return rows[0] ? mapProfile(rows[0]) : null
  }

  async getSeal(id: string): Promise<OracleSealRow | null> {
    const rows = await this.query('SELECT * FROM FR_SEALS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id }, ['SEAL_SIGNATURE'])
    return rows[0] ? mapSeal(rows[0]) : null
  }

  async getQrTokenByHash(tokenHash: string): Promise<{ id: string; sealId: string; active: boolean } | null> {
    const rows = await this.query('SELECT ID, SEAL_ID, ACTIVE FROM FR_QR_TOKENS WHERE TOKEN_HASH = :tokenHash FETCH FIRST 1 ROWS ONLY', { tokenHash })
    if (rows.length === 0) return null
    return { id: textValue(rows[0], 'ID'), sealId: textValue(rows[0], 'SEAL_ID'), active: booleanValue(rows[0], 'ACTIVE') }
  }

  /** Histórico terminal do ativo (LGPD-safe) para o dossiê — estados fechados com snapshot. */
  async listTerminalInspections(
    equipmentId: string,
    limit = 10,
  ): Promise<Array<{ inspection: OracleInspectionRow; snapshot: OracleScoreSnapshotRow }>> {
    const base = await this.listInspections({ equipmentId, page: 1, pageSize: 1000 })
    const terminal = base.rows.filter((row) =>
      ['APPROVED_SEAL', 'REJECTED', 'RE_INSPECTION_REQUESTED', 'SUPERSEDED'].includes(row.status),
    )
    if (terminal.length === 0) return []
    const inspectionList = bindList('inspection', terminal.map((row) => row.id))
    const scores = await this.query(
      `SELECT ${SCORE_COLUMNS.join(', ')} FROM FR_SCORE_SNAPSHOTS WHERE INSPECTION_ID IN (${inspectionList.sql})`,
      inspectionList.binds,
      JSON_COLUMNS,
    )
    const scoreMap = new Map(scores.map((row) => [textValue(row, 'INSPECTION_ID'), mapScore(row)]))
    return terminal
      .filter((row) => scoreMap.has(row.id))
      .slice(0, limit)
      .map((inspection) => ({ inspection, snapshot: scoreMap.get(inspection.id)! }))
  }

  // ---------------------------------------------------------------------------
  // Console administrativo (S1·b4) — DATA_ADMIN_DEMO
  // ---------------------------------------------------------------------------

  async countOverview(): Promise<{
    inspections: number
    pendingReview: number
    evidenceAssets: number
    equipment: number
    equipmentProfiles: number
    seals: number
  }> {
    const [i] = await this.query<OracleRow>('SELECT COUNT(*) AS CNT FROM FR_INSPECTIONS')
    const [p] = await this.query<OracleRow>("SELECT COUNT(*) AS CNT FROM FR_INSPECTIONS WHERE STATUS = 'PENDING_REVIEW'")
    const [e] = await this.query<OracleRow>('SELECT COUNT(*) AS CNT FROM FR_EVIDENCE_ASSETS')
    const [eq] = await this.query<OracleRow>('SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT')
    const [prof] = await this.query<OracleRow>('SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT_PROFILES')
    const [s] = await this.query<OracleRow>('SELECT COUNT(*) AS CNT FROM FR_SEALS')
    return {
      inspections: numberValue(i, 'CNT'),
      pendingReview: numberValue(p, 'CNT'),
      evidenceAssets: numberValue(e, 'CNT'),
      equipment: numberValue(eq, 'CNT'),
      equipmentProfiles: numberValue(prof, 'CNT'),
      seals: numberValue(s, 'CNT'),
    }
  }

  /**
   * Contagem de evidências por status da análise (S-C/C3) — uma query com GROUP BY,
   * para o console mostrar a profundidade real da fila (queued/failed/done) sem varrer
   * linhas no app. Status fora desses três são ignorados.
   */
  async countEvidenceByStatus(): Promise<{ queued: number; failed: number; done: number }> {
    const rows = await this.query<OracleRow>(
      'SELECT STATUS, COUNT(*) AS CNT FROM FR_EVIDENCE_ASSETS GROUP BY STATUS',
    )
    const counts = { queued: 0, failed: 0, done: 0 }
    for (const row of rows) {
      const status = textValue(row, 'STATUS')
      const cnt = numberValue(row, 'CNT')
      if (status === 'QUEUED') counts.queued = cnt
      else if (status === 'FAILED') counts.failed = cnt
      else if (status === 'DONE') counts.done = cnt
    }
    return counts
  }

  async listAuditLogs(options: {
    entityType?: string
    entityId?: string
    actorId?: string
    action?: string
    page: number
    pageSize: number
  }): Promise<{ rows: Array<{ id: number; entityType: string; entityId: string; actorId: string | null; action: string; requestId: string | null; occurredAt: Date; before: unknown; after: unknown }>; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.entityType) { predicates.push('ENTITY_TYPE = :entityType'); binds.entityType = options.entityType }
    if (options.entityId) { predicates.push('ENTITY_ID = :entityId'); binds.entityId = options.entityId }
    if (options.actorId) { predicates.push('ACTOR_ID = :actorId'); binds.actorId = options.actorId }
    if (options.action) { predicates.push('ACTION = :action'); binds.action = options.action }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize
    binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT ID, ENTITY_TYPE, ENTITY_ID, ACTOR_ID, ACTION, REQUEST_ID, BEFORE_JSON, AFTER_JSON, OCCURRED_AT
       FROM FR_AUDIT_LOG ${where} ORDER BY OCCURRED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
      ['BEFORE_JSON', 'AFTER_JSON'],
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_AUDIT_LOG ${where}`, countBinds)
    return {
      rows: rows.map((row) => ({
        id: numberValue(row, 'ID'),
        entityType: textValue(row, 'ENTITY_TYPE'),
        entityId: textValue(row, 'ENTITY_ID'),
        actorId: nullableText(row, 'ACTOR_ID'),
        action: textValue(row, 'ACTION'),
        requestId: nullableText(row, 'REQUEST_ID'),
        occurredAt: dateValue(row, 'OCCURRED_AT'),
        before: jsonValue(row, 'BEFORE_JSON'),
        after: jsonValue(row, 'AFTER_JSON'),
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  async listOrganizations(options: { type?: string; page: number; pageSize: number }): Promise<{
    rows: Array<{ id: string; type: string; name: string; cnpj: string | null; status: string; createdAt: Date; farmCount: number; equipmentCount: number; memberCount: number }>
    total: number
  }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.type) { predicates.push('o.TYPE = :type'); binds.type = options.type }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize
    binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT o.ID, o.TYPE, o.NAME, o.CNPJ, o.STATUS, o.CREATED_AT,
         (SELECT COUNT(*) FROM FR_FARMS f WHERE f.ORGANIZATION_ID = o.ID AND f.ACTIVE = 1) AS FARM_COUNT,
         (SELECT COUNT(*) FROM FR_EQUIPMENT e JOIN FR_FARMS f2 ON e.CURRENT_FARM_ID = f2.ID WHERE f2.ORGANIZATION_ID = o.ID) AS EQUIPMENT_COUNT,
         (SELECT COUNT(*) FROM FR_ORG_MEMBERSHIPS m WHERE m.ORGANIZATION_ID = o.ID AND m.STATUS = 'ACTIVE') AS MEMBER_COUNT
       FROM FR_ORGANIZATIONS o ${where} ORDER BY o.CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_ORGANIZATIONS o ${where}`, countBinds)
    return {
      rows: rows.map((row) => ({
        id: textValue(row, 'ID'), type: textValue(row, 'TYPE'), name: textValue(row, 'NAME'), cnpj: nullableText(row, 'CNPJ'),
        status: textValue(row, 'STATUS'), createdAt: dateValue(row, 'CREATED_AT'),
        farmCount: numberValue(row, 'FARM_COUNT'), equipmentCount: numberValue(row, 'EQUIPMENT_COUNT'), memberCount: numberValue(row, 'MEMBER_COUNT'),
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  async getOrganization(id: string): Promise<{ id: string; type: string; name: string; cnpj: string | null; status: string; createdAt: Date } | null> {
    const rows = await this.query('SELECT ID, TYPE, NAME, CNPJ, STATUS, CREATED_AT FROM FR_ORGANIZATIONS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), type: textValue(rows[0], 'TYPE'), name: textValue(rows[0], 'NAME'),
      cnpj: nullableText(rows[0], 'CNPJ'), status: textValue(rows[0], 'STATUS'), createdAt: dateValue(rows[0], 'CREATED_AT'),
    }
  }

  async listMembershipsByOrg(orgId: string): Promise<Array<{
    id: string
    role: string
    status: string
    createdAt: Date
    userId: string
    clerkId: string
    email: string
    userName: string
  }>> {
    const rows = await this.query(
      `SELECT m.ID, m.ROLE, m.STATUS, m.CREATED_AT, u.ID AS U_ID, u.CLERK_ID, u.EMAIL, u.NAME
       FROM FR_ORG_MEMBERSHIPS m INNER JOIN FR_USERS u ON u.ID = m.USER_ID
       WHERE m.ORGANIZATION_ID = :orgId ORDER BY m.CREATED_AT DESC`,
      { orgId },
    )
    return rows.map((row) => ({
      id: textValue(row, 'ID'), role: textValue(row, 'ROLE'), status: textValue(row, 'STATUS'), createdAt: dateValue(row, 'CREATED_AT'),
      userId: textValue(row, 'U_ID'), clerkId: textValue(row, 'CLERK_ID'), email: nullableText(row, 'EMAIL') ?? '', userName: textValue(row, 'NAME'),
    }))
  }

  async listFarmsByOrg(orgId: string): Promise<OracleFarmRow[]> {
    const rows = await this.query('SELECT * FROM FR_FARMS WHERE ORGANIZATION_ID = :orgId ORDER BY NAME', { orgId })
    return rows.map(mapFarm)
  }

  async searchUsers(options: { q?: string; page: number; pageSize: number }): Promise<{ rows: Array<{ id: string; clerkId: string; email: string; name: string; role: string; active: boolean; createdAt: Date }>; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.q) {
      predicates.push('(UPPER(EMAIL) LIKE UPPER(:q) OR UPPER(NAME) LIKE UPPER(:q))')
      binds.q = `%${options.q}%`
    }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize
    binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT ID, CLERK_ID, EMAIL, NAME, ROLE, ACTIVE, CREATED_AT FROM FR_USERS ${where} ORDER BY CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_USERS ${where}`, countBinds)
    return {
      rows: rows.map((row) => ({
        id: textValue(row, 'ID'), clerkId: textValue(row, 'CLERK_ID'), email: nullableText(row, 'EMAIL') ?? '', name: textValue(row, 'NAME'),
        role: textValue(row, 'ROLE'), active: booleanValue(row, 'ACTIVE'), createdAt: dateValue(row, 'CREATED_AT'),
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  async listSealsWithEquipment(options: { status?: string; page: number; pageSize: number }): Promise<{ rows: Array<{ seal: OracleSealRow; equipment: OracleEquipmentRow }>; total: number }> {
    const binds: Record<string, unknown> = {}
    let predicate = ''
    if (options.status) { predicate = 'WHERE s.STATUS = :status'; binds.status = options.status }
    binds.offset = (options.page - 1) * options.pageSize
    binds.pageSize = options.pageSize
    // `e.*` colidiria com `s.*` (ID/STATUS/etc.); aliases E_ seguem o padrão do listExpiringSeals.
    const rows = await this.query(
      `SELECT s.*, e.ID AS E_ID, e.ORGANIZATION_ID AS E_ORGANIZATION_ID, e.CURRENT_FARM_ID AS E_CURRENT_FARM_ID,
              e.NAME AS E_NAME, e.TYPE AS E_TYPE, e.MAKE AS E_MAKE, e.MODEL AS E_MODEL, e.SERIAL_NUMBER AS E_SERIAL_NUMBER,
              e.FABRICATION_YEAR AS E_FABRICATION_YEAR, e.TOTAL_OPERATING_HOURS AS E_TOTAL_OPERATING_HOURS,
              e.OPERATION_MODE_DEFAULT AS E_OPERATION_MODE_DEFAULT, e.STATUS AS E_STATUS,
              e.CURRENT_PROFILE_ID AS E_CURRENT_PROFILE_ID, e.CURRENT_SEAL_ID AS E_CURRENT_SEAL_ID,
              e.CREATED_AT AS E_CREATED_AT, e.UPDATED_AT AS E_UPDATED_AT
       FROM FR_SEALS s INNER JOIN FR_EQUIPMENT e ON e.ID = s.EQUIPMENT_ID ${predicate} ORDER BY s.CREATED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
      ['SEAL_SIGNATURE'],
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_SEALS s ${predicate}`, countBinds)
    return {
      rows: rows.map((row) => ({
        seal: mapSeal(row),
        equipment: mapEquipment(
          Object.fromEntries(Object.entries(row).filter(([key]) => key.startsWith('E_')).map(([key, entry]) => [key.slice(2), entry])),
        ),
      })),
      total: numberValue(count[0], 'CNT'),
    }
  }

  async getUserById(id: string): Promise<{ id: string; clerkId: string; email: string; name: string; role: string; active: boolean; createdAt: Date } | null> {
    const rows = await this.query('SELECT ID, CLERK_ID, EMAIL, NAME, ROLE, ACTIVE, CREATED_AT FROM FR_USERS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id })
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), clerkId: textValue(rows[0], 'CLERK_ID'), email: nullableText(rows[0], 'EMAIL') ?? '', name: textValue(rows[0], 'NAME'),
      role: textValue(rows[0], 'ROLE'), active: booleanValue(rows[0], 'ACTIVE'), createdAt: dateValue(rows[0], 'CREATED_AT'),
    }
  }

  async getUserByEmail(email: string): Promise<{ id: string; clerkId: string; email: string; name: string; role: string; active: boolean; createdAt: Date } | null> {
    const rows = await this.query('SELECT ID, CLERK_ID, EMAIL, NAME, ROLE, ACTIVE, CREATED_AT FROM FR_USERS WHERE EMAIL = :email FETCH FIRST 1 ROWS ONLY', { email })
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), clerkId: textValue(rows[0], 'CLERK_ID'), email: nullableText(rows[0], 'EMAIL') ?? '', name: textValue(rows[0], 'NAME'),
      role: textValue(rows[0], 'ROLE'), active: booleanValue(rows[0], 'ACTIVE'), createdAt: dateValue(rows[0], 'CREATED_AT'),
    }
  }

  async getUserByClerkId(clerkId: string): Promise<{ id: string; clerkId: string; email: string; name: string; role: string; active: boolean; createdAt: Date } | null> {
    const rows = await this.query('SELECT ID, CLERK_ID, EMAIL, NAME, ROLE, ACTIVE, CREATED_AT FROM FR_USERS WHERE CLERK_ID = :clerkId FETCH FIRST 1 ROWS ONLY', { clerkId })
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), clerkId: textValue(rows[0], 'CLERK_ID'), email: nullableText(rows[0], 'EMAIL') ?? '', name: textValue(rows[0], 'NAME'),
      role: textValue(rows[0], 'ROLE'), active: booleanValue(rows[0], 'ACTIVE'), createdAt: dateValue(rows[0], 'CREATED_AT'),
    }
  }

  async getOrganizationByCnpj(cnpj: string): Promise<{ id: string; type: string; name: string; cnpj: string; status: string } | null> {
    const rows = await this.query('SELECT ID, TYPE, NAME, CNPJ, STATUS FROM FR_ORGANIZATIONS WHERE CNPJ = :cnpj FETCH FIRST 1 ROWS ONLY', { cnpj })
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), type: textValue(rows[0], 'TYPE'), name: textValue(rows[0], 'NAME'),
      cnpj: textValue(rows[0], 'CNPJ'), status: textValue(rows[0], 'STATUS'),
    }
  }

  async getMembershipById(id: string, organizationId: string): Promise<{ id: string; role: string; status: string; userId: string } | null> {
    const rows = await this.query(
      'SELECT ID, ROLE, STATUS, USER_ID FROM FR_ORG_MEMBERSHIPS WHERE ID = :id AND ORGANIZATION_ID = :organizationId FETCH FIRST 1 ROWS ONLY',
      { id, organizationId },
    )
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'), role: textValue(rows[0], 'ROLE'), status: textValue(rows[0], 'STATUS'), userId: textValue(rows[0], 'USER_ID'),
    }
  }

  async getMembershipByOrgAndUser(organizationId: string, userId: string): Promise<{ id: string; role: string; status: string; createdAt: Date } | null> {
    const rows = await this.query(
      'SELECT ID, ROLE, STATUS, CREATED_AT FROM FR_ORG_MEMBERSHIPS WHERE ORGANIZATION_ID = :organizationId AND USER_ID = :userId FETCH FIRST 1 ROWS ONLY',
      { organizationId, userId },
    )
    if (rows.length === 0) return null
    return {
      id: textValue(rows[0], 'ID'),
      role: textValue(rows[0], 'ROLE'),
      status: textValue(rows[0], 'STATUS'),
      createdAt: dateValue(rows[0], 'CREATED_AT'),
    }
  }

  async countActiveOwners(organizationId: string, excludeMembershipId?: string): Promise<number> {
    const binds: Record<string, unknown> = { organizationId }
    let exclude = ''
    if (excludeMembershipId) { exclude = ' AND ID <> :excludeId'; binds.excludeId = excludeMembershipId }
    const rows = await this.query(
      `SELECT COUNT(*) AS CNT FROM FR_ORG_MEMBERSHIPS WHERE ORGANIZATION_ID = :organizationId AND ROLE = 'OWNER' AND STATUS = 'ACTIVE'${exclude}`,
      binds,
    )
    return numberValue(rows[0], 'CNT')
  }

  async listActiveSeals(farmIds?: string[], farmId?: string): Promise<OracleSealRow[]> {
    if (farmIds && farmIds.length === 0) return []
    const binds: Record<string, unknown> = {}
    let farmPredicate = ''
    if (farmIds) { const list = bindList('farm', farmIds); Object.assign(binds, list.binds); farmPredicate = `AND e.CURRENT_FARM_ID IN (${list.sql})` }
    if (farmId) { farmPredicate += ' AND e.CURRENT_FARM_ID = :farmId'; binds.farmId = farmId }
    const rows = await this.query(`SELECT s.* FROM FR_SEALS s INNER JOIN FR_EQUIPMENT e ON e.ID = s.EQUIPMENT_ID WHERE s.STATUS = 'ACTIVE' ${farmPredicate}`, binds, ['SEAL_SIGNATURE'])
    return rows.map(mapSeal)
  }

  async listExpiringSeals(farmIds: string[] | undefined, horizon: Date, farmId?: string): Promise<Array<{ seal: OracleSealRow; equipment: OracleEquipmentRow }>> {
    if (farmIds && farmIds.length === 0) return []
    const binds: Record<string, unknown> = { horizon }
    let predicate = 's.STATUS = \'ACTIVE\' AND s.VALID_UNTIL IS NOT NULL AND s.VALID_UNTIL <= :horizon'
    if (farmIds) { const list = bindList('farm', farmIds); Object.assign(binds, list.binds); predicate += ` AND e.CURRENT_FARM_ID IN (${list.sql})` }
    if (farmId) { predicate += ' AND e.CURRENT_FARM_ID = :farmId'; binds.farmId = farmId }
    const rows = await this.query(`SELECT s.*, e.ID AS E_ID, e.ORGANIZATION_ID AS E_ORGANIZATION_ID, e.CURRENT_FARM_ID AS E_CURRENT_FARM_ID, e.NAME AS E_NAME, e.TYPE AS E_TYPE, e.MAKE AS E_MAKE, e.MODEL AS E_MODEL, e.SERIAL_NUMBER AS E_SERIAL_NUMBER, e.FABRICATION_YEAR AS E_FABRICATION_YEAR, e.TOTAL_OPERATING_HOURS AS E_TOTAL_OPERATING_HOURS, e.OPERATION_MODE_DEFAULT AS E_OPERATION_MODE_DEFAULT, e.STATUS AS E_STATUS, e.CURRENT_PROFILE_ID AS E_CURRENT_PROFILE_ID, e.CURRENT_SEAL_ID AS E_CURRENT_SEAL_ID, e.CREATED_AT AS E_CREATED_AT, e.UPDATED_AT AS E_UPDATED_AT FROM FR_SEALS s INNER JOIN FR_EQUIPMENT e ON e.ID = s.EQUIPMENT_ID WHERE ${predicate} ORDER BY s.VALID_UNTIL ASC`, binds, ['SEAL_SIGNATURE'])
    return rows.map((row) => ({ seal: mapSeal(row), equipment: mapEquipment(Object.fromEntries(Object.entries(row).filter(([key]) => key.startsWith('E_')).map(([key, entry]) => [key.slice(2), entry]))) }))
  }

  // -- Fila de solicitações de papel (ADR-0006) --------------------------------

  /** Pedido PENDING do usuário (no máximo um pelo índice funcional único). */
  async getPendingRoleRequest(userId: string): Promise<OracleRoleRequestRow | null> {
    const rows = await this.query(
      `SELECT ID, USER_ID, CLERK_ID, REQUESTED_ROLE, STATUS, NOTE, DECIDED_BY, DECISION_NOTE, REQUESTED_AT, DECIDED_AT
       FROM FR_ROLE_REQUESTS WHERE USER_ID = :userId AND STATUS = 'PENDING' FETCH FIRST 1 ROWS ONLY`,
      { userId },
    )
    return rows[0] ? mapRoleRequest(rows[0]) : null
  }

  /** Pedido por id (decisão no console admin). */
  async getRoleRequest(id: string): Promise<OracleRoleRequestRow | null> {
    const rows = await this.query(
      `SELECT ID, USER_ID, CLERK_ID, REQUESTED_ROLE, STATUS, NOTE, DECIDED_BY, DECISION_NOTE, REQUESTED_AT, DECIDED_AT
       FROM FR_ROLE_REQUESTS WHERE ID = :id FETCH FIRST 1 ROWS ONLY`,
      { id },
    )
    return rows[0] ? mapRoleRequest(rows[0]) : null
  }

  /** Lista paginada de pedidos com o usuário (join FR_USERS) para o console. */
  async listRoleRequests(options: { status?: string; page: number; pageSize: number }): Promise<{ rows: OracleRoleRequestRow[]; total: number }> {
    const predicates: string[] = []
    const binds: Record<string, unknown> = {}
    if (options.status) { predicates.push('r.STATUS = :status'); binds.status = options.status }
    const where = predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''
    binds.offset = (options.page - 1) * options.pageSize
    binds.pageSize = options.pageSize
    const rows = await this.query(
      `SELECT r.ID, r.USER_ID, r.CLERK_ID, r.REQUESTED_ROLE, r.STATUS, r.NOTE, r.DECIDED_BY, r.DECISION_NOTE,
              r.REQUESTED_AT, r.DECIDED_AT, u.NAME AS USER_NAME, u.EMAIL AS USER_EMAIL
       FROM FR_ROLE_REQUESTS r INNER JOIN FR_USERS u ON u.ID = r.USER_ID
       ${where} ORDER BY r.REQUESTED_AT DESC OFFSET :offset ROWS FETCH NEXT :pageSize ROWS ONLY`,
      binds,
    )
    const countBinds = { ...binds }; delete countBinds.offset; delete countBinds.pageSize
    const count = await this.query(`SELECT COUNT(*) AS CNT FROM FR_ROLE_REQUESTS r ${where}`, countBinds)
    return { rows: rows.map(mapRoleRequest), total: numberValue(count[0], 'CNT') }
  }
}

export function oracleRowAsDb<T>(row: unknown): T {
  return row as T
}
