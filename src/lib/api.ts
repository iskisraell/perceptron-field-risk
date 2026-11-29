/**
 * api.ts — cliente HTTP tipado do frontend (Sompo Field Risk).
 *
 * Espelha `server/src/types/contracts.ts` (DTOs REST em camelCase — convenção do
 * `openapi.yaml`) e o envelope de erro de `docs/design/api-contract.md` §4.
 * O frontend é consumidor fiel: os métodos de mutação enviam SOMENTE evidência
 * bruta (campos de julgamento de IA são rejeitados pelo backend com 400 — ver
 * `CreateInspectionRequest` / `AIJudgmentField`).
 *
 * Auth: token Bearer injetado no momento da chamada via `useAuth().getToken()`
 * (Clerk). NUNCA persistimos o JWT. O `apiClient` é um singleton; o token provider
 * é registrado pelo `ApiBootstrap` em `App.tsx` (ou manualmente via
 * `setApiTokenProvider`).
 *
 * Resiliência: timeout por requisição + retry com backoff em 429/5xx/erro de rede.
 */

// ---------------------------------------------------------------------------
// §1 — Contratos canônicos (espelho de server/src/types/contracts.ts)
// ---------------------------------------------------------------------------

/** Classificação canônica do score — vistoria e perfil (C9/C1). */
export type Classification = 'BAIXO' | 'MODERADO' | 'ALTO' | 'CRITICO'

/** Veredito do eixo de contexto (C9) — NÃO reusa a `Classification`. */
export type ContextVerdict = 'NORMAL' | 'ATENCAO' | 'CRITICO'

/** Slots de evidência (C3). `CONDITION_DETAIL` foi substituído por `LATERAL_VIEW`. */
export type EvidenceSlot = 'FRONT_VIEW' | 'LATERAL_VIEW' | 'SERIAL_PLATE'

/** Tendência do perfil do equipamento (C1). */
export type Trend = 'MELHORANDO' | 'PIORANDO' | 'ESTAVEL' | 'INSUFICIENTE'

/** Status do pipeline da vistoria (C8 inclui `SUPERSEDED`). */
export type InspectionStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PROCESSING'
  | 'PENDING_REVIEW'
  | 'APPROVED_SEAL'
  | 'REJECTED'
  | 'RE_INSPECTION_REQUESTED'
  | 'FAILED_UPLOAD'
  | 'PROCESSING_FAILED'
  | 'SUPERSEDED'

/** Tom visual de um status na UI (P0 analytics) — formatação, nunca julgamento. */
export type StatusTone = 'neutral' | 'ok' | 'warn' | 'danger'

/**
 * Mapa canônico `inspection_status` → `{ label, tone }` (P0 analytics, C8).
 * Espelho de `server/src/types/contracts.ts`. A UI formata daqui e NUNCA computa risco.
 */
export const INSPECTION_STATUS_META: Record<InspectionStatus, { label: string; tone: StatusTone }> = {
  DRAFT: { label: 'Rascunho', tone: 'neutral' },
  SUBMITTED: { label: 'Enviada · aguardando análise', tone: 'neutral' },
  PROCESSING: { label: 'Em análise', tone: 'neutral' },
  PENDING_REVIEW: { label: 'Aguardando revisão de especialista', tone: 'warn' },
  APPROVED_SEAL: { label: 'Aprovada · selo emitido', tone: 'ok' },
  REJECTED: { label: 'Vistoria não aprovada', tone: 'danger' },
  RE_INSPECTION_REQUESTED: { label: 'Nova vistoria pedida', tone: 'warn' },
  FAILED_UPLOAD: { label: 'Falha no envio', tone: 'danger' },
  PROCESSING_FAILED: { label: 'Falha na análise', tone: 'danger' },
  SUPERSEDED: { label: 'Substituída por vistoria recente', tone: 'neutral' },
}

/** Status do equipamento (derivado do workflow de selo/vistoria). */
export type EquipmentStatus =
  | 'NEEDS_INITIAL_INSPECTION'
  | 'PENDING_REVIEW'
  | 'APPROVED_SEAL'
  | 'REJECTED'
  | 'RE_INSPECTION_REQUESTED'
  | 'SEAL_EXPIRED'

/** Status do certificado Selo (CPC). */
export type SealStatus = 'DRAFT' | 'ACTIVE' | 'EXPIRED' | 'SUPERSEDED' | 'REVOKED'

/**
 * Aviso de vencimento do selo (S2b) — sinal de ESTADO do certificado. NUNCA é
 * score, classificação ou probabilidade: não alimenta o motor nem o guardião.
 */
export type SealExpiryWarning = 'EXPIRING_30D' | 'EXPIRING_60D'

/** Status da evidência — `NEEDS_REVIEW` (evidência) ≠ `PENDING_REVIEW` (inspeção). */
export type EvidenceStatus = 'QUEUED' | 'ANALYZING' | 'DONE' | 'FAILED' | 'NEEDS_REVIEW'

/** Modo de operação declarado pelo operador. */
export type OperationMode = 'CAMPO' | 'TRANSPORTE'

/** Flags de qualidade de evidência do formato B (fora dos eixos). */
export type EvidenceFlag =
  | 'PHOTO_QUALITY_POOR_FRONT'
  | 'PHOTO_QUALITY_POOR_LATERAL'
  | 'PHOTO_QUALITY_POOR_SERIAL'
  | 'PHOTO_MISSING'
  | 'SERIAL_ILLEGIBLE'
  | 'OBSTRUCTION'
  | 'LOW_CONFIDENCE'
  | 'CONTEXT_PARTIAL'

/** Motivo do selo no dossiê público — enum estruturado (C13), nunca comentário livre. */
export type SealReason =
  | 'ELIGIBLE'
  | 'INSUFFICIENT_HISTORY'
  | 'DIVERGENCE_RECURRENT'
  | 'REJECTED_RECENT'
  | 'CRITICAL_FAILURE_RECENT'
  | 'FRAUD_CONFIRMED'
  | 'SEAL_REVOKED'
  | 'PENDING_REVIEW'
  // D2: estados do certificado que também viram motivo público (nunca 'SEAL_REVOKED').
  | 'EXPIRED'
  | 'SUPERSEDED'

/** Decisão do revisor humano (`reviewer_decisions.decision`). */
export type ReviewerDecisionType = 'APPROVED_SEAL' | 'REJECTED' | 'RE_INSPECTION_REQUESTED'

/** `finish_reason` do provider. */
export type FinishReason = 'OK' | 'MAX_TOKENS' | 'SAFETY' | 'RECITATION' | 'OTHER'

/** Severidade de `history_flags` do perfil. */
export type HistoryFlagSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

/** Papel do usuário — espelho do claim Clerk (`users.role`). */
export type Role = 'RURAL_USER' | 'SOMPO_REVIEWER' | 'DATA_ADMIN_DEMO' | 'FIELD_OPERATOR'

/** Escopo de acesso Sompo (`sompo_access_assignments.scope_type`). */
export type ScopeType = 'FARM' | 'PORTFOLIO' | 'EQUIPMENT'

/** Eixo do item de checklist (C6: item DECLARADO pertence a `OPERATIONAL_COMPLIANCE`). */
export type ChecklistAxis = 'PHYSICAL_CONDITION' | 'OPERATIONAL_COMPLIANCE' | 'CONTEXT'

/** Nomes canônicos dos eixos do formato B. */
export type AxisName = 'physical_condition' | 'operational_compliance' | 'context'

/** Nível de risco climático normalizado para o contexto. */
export type WeatherRiskLevel = 'NORMAL' | 'ATTENTION' | 'CRITICAL'

/** Veredito do guardião (fatos binários persistidos em `score_snapshots.guardian_verdicts`). */
export type GuardianVerdict =
  | 'CRITICAL_FAILURE'
  | 'PHASH_DUPLICATE'
  | 'GPS_DIVERGENT'
  | 'SERIAL_MISMATCH'
  | 'CHECKLIST_VISION_DIVERGENT'
  | 'LOW_EVIDENCE_CONFIDENCE'

/** Veredito de um eixo de condição física / conformidade operacional. */
export interface AxisVerdict {
  verdict: Classification
  /** Códigos estáveis do Anexo A da rubrica (C11). */
  factors: string[]
  observations: string[]
}

/** Veredito do eixo de contexto (C9) — enum próprio, não reusa `Classification`. */
export interface ContextAxisVerdict {
  verdict: ContextVerdict
  /** Códigos estáveis do Anexo A da rubrica (C11). */
  factors: string[]
  observations: string[]
}

/** Os três eixos do formato B. */
export interface FormatBAxis {
  physical_condition: AxisVerdict
  operational_compliance: AxisVerdict
  context: ContextAxisVerdict
}

/**
 * Formato B — saída estruturada do Gemini que decide o score de vistoria (ADR-0003).
 * O backend é guardião de fatos: o frontend NUNCA envia esses campos.
 */
export interface FormatB {
  riskScore: number
  classification: Classification
  axis: FormatBAxis
  divergence: string[]
  evidence_flags: EvidenceFlag[]
  ai_confidence: number
  needs_human_review: boolean
  recommendation: string
}

/** `generation_config` da chamada (P3/C5) — reprodutibilidade. */
export interface GenerationConfig {
  temperature: number
  topP: number
  seed: number
}

/** `photo_hashes` (P3/C5) — sha256 por slot. */
export interface PhotoHashes {
  front_view?: string | null
  lateral_view?: string | null
  serial_plate?: string | null
}

/** Consolidação por eixo no perfil. */
export interface AxisSummaryEntry {
  trend: Trend
  consistent: boolean
  observations: string[]
}

/** Conformidade consistente (ADR-0002). */
export interface ProfileCompliance {
  consistent: boolean
  consistent_axis: string[]
  inconsistent_axis: string[]
  observations: string[]
}

/** Flag de história do perfil. `blocking=true` ⇒ por si só impede a elegibilidade do Selo. */
export interface HistoryFlag {
  code: string
  severity: HistoryFlagSeverity
  detail: string
  blocking: boolean
}

/** Recomendação de elegibilidade do Selo (C12/ADR-0002) — propriedade do perfil. */
export interface ProfileSeal {
  eligible: boolean
  reason: string
  blocking_flags: string[]
}

/** Janela aplicada no perfil (C2). */
export interface ProfileWindow {
  included_count: number
  min_at: string
  max_at: string
  pending_review_count: number
}

/** Veredito do ativo — `asset_score` é canônico; `profile_score`/`riskScore` NÃO existem (C1). */
export interface EquipmentProfileVerdict {
  asset_score: number
  asset_classification: Classification
  trend: Trend
  trend_basis: string
  axis_summary: {
    physical_condition: AxisSummaryEntry
    operational_compliance: AxisSummaryEntry
    context: AxisSummaryEntry
  }
  compliance: ProfileCompliance
  history_flags: HistoryFlag[]
  seal: ProfileSeal
  recommendation: string
  awaiting_review: boolean
  ai_confidence: number
  needs_human_review: boolean
}

/** `inspections.sidecar_json` — metadados DECLARADOS no device (EXIF morre no device, LGPD). */
export interface SidecarJson {
  appId: string
  userId: string
  deviceId: string
  gps: GpsPoint
  timestamp: string
  serial: string
  [key: string]: unknown
}

/** `inspections.context_json` — contexto normalizado para o Gemini (resumo clima/telemetria). */
export interface ContextJson {
  weather_level?: WeatherRiskLevel
  temp_c?: number
  humidity_pct?: number
  wind_speed_kmh?: number
  precipitation_mm?: number
  flood_risk?: string
  telemetry?: Record<string, unknown>
  modo?: OperationMode
  [key: string]: unknown
}

export interface GpsPoint {
  lat: number
  lng: number
  accuracyM: number
}

export interface ChecklistItemInput {
  itemCode: string
  passed: boolean
}

/**
 * POST /api/inspections — SOMENTE evidência bruta. Campos de julgamento de IA
 * (ver `AIJudgmentField`) são rejeitados com 400. `occurredAt` é o timestamp
 * local do device ao concluir o wizard (C4).
 */
export interface CreateInspectionRequest {
  clientRequestId: string
  equipmentId: string
  farmId: string
  operationMode: OperationMode
  occurredAt: string
  gps: GpsPoint
  checklist: ChecklistItemInput[]
  /** 3 slots já confirmados (`DONE`): FRONT_VIEW, LATERAL_VIEW, SERIAL_PLATE (C3). */
  evidenceAssetIds: string[]
  /** S3/S4: vistoria de abertura — cria a operação de turno vinculada (Oracle-only). */
  isOpening?: boolean
}

/** Campos de julgamento de IA proibidos no `POST /api/inspections` — snake_case OU camelCase (C9). */
export type AIJudgmentField =
  | 'riskScore'
  | 'classification'
  | 'axis'
  | 'divergence'
  | 'evidenceFlags'
  | 'aiConfidence'
  | 'needsHumanReview'
  | 'recommendation'
  | 'score'
  | 'verdict'
  | 'risk_score'
  | 'evidence_flags'
  | 'ai_confidence'
  | 'needs_human_review'

export interface EvidenceAsset {
  id: string
  uploadId?: string
  inspectionId?: string | null
  slot: EvidenceSlot
  status: EvidenceStatus
  sha256: string
  sizeBytes: number
  phash?: string | null
  analyzedAt?: string | null
}

export interface WeatherSnapshot {
  provider?: string
  temp_c?: number
  precipitation_mm?: number
  conditions?: string
  weather_risk_level?: WeatherRiskLevel
  flood_risk?: string
}

/** Análise Gemini (formato B) exposta na API — campos obrigatórios do OpenAPI em snake_case (C9). */
export interface GeminiAnalysis {
  riskScore: number
  classification: Classification
  axis: FormatBAxis
  divergence: string[]
  evidence_flags: EvidenceFlag[]
  ai_confidence: number
  needs_human_review: boolean
  recommendation: string
}

/** Snapshot imutável (append-only) da vistoria. Elegibilidade do Selo NÃO vive aqui (C12). */
export interface ScoreSnapshot {
  inspectionId: string
  riskScore: number
  classification: Classification
  recommendation?: string
  promptVersion?: string
  schemaVersion?: string
  rubricVersion?: string
  generationConfig?: GenerationConfig
  photoHashes?: PhotoHashes
  engineVersion?: string
  configHash?: string
  rowHash: string
  prevHash?: string | null
}

/** Vistoria (REST) — resumo ou completa conforme a rota. */
export interface Inspection {
  id: string
  clientRequestId: string
  equipmentId: string
  farmId: string
  operatorId?: string
  operationMode: OperationMode
  status: InspectionStatus
  gps?: GpsPoint
  checklist?: ChecklistItemInput[]
  evidence?: EvidenceAsset[]
  weather?: WeatherSnapshot
  geminiAnalysis?: GeminiAnalysis
  scoreSnapshot?: ScoreSnapshot
  occurredAt?: string
  submittedAt?: string
  completedAt?: string | null
  /** S3/S4: operação de turno vinculada quando a vistoria é de abertura. */
  operationId?: string | null
}

// ---------------------------------------------------------------------------
// Operação de campo (S3/S4)
// ---------------------------------------------------------------------------

export type OperationStatus = 'START_PENDING' | 'ACTIVE' | 'PAUSED' | 'FINISHED' | 'CANCELLED'
export type OperationEventType = 'STARTED' | 'PAUSED' | 'RESUMED' | 'FINISHED' | 'CANCELLED'
export type MeterReadingSource =
  | 'APP_CAPTURED'
  | 'TELEMETRY_REAL_ANONYMIZED_EXTERNAL'
  | 'SYNTHETIC_REPLAY'
  | 'DERIVED_SESSION_TIME'

export interface OperationEvent {
  id: number
  operationId: string
  eventType: OperationEventType
  occurredAt: string
  requestId: string | null
}

export interface Operation {
  id: string
  organizationId: string
  farmId: string
  farmName?: string
  equipmentId: string
  equipment?: { id: string; make: string; model: string; serialNumber: string } | null
  operatorId: string
  openingInspectionId?: string | null
  status: OperationStatus
  startedAt?: string | null
  pausedAt?: string | null
  resumedAt?: string | null
  finishedAt?: string | null
  cancelledAt?: string | null
  finalMeterReading?: number | null
  createdAt: string
  updatedAt: string
  events?: OperationEvent[]
  latestMeterReading?: { valueHours: number; capturedAt: string } | null
}

export interface MeterReading {
  id: string
  equipmentId: string
  operationId?: string | null
  inspectionId?: string | null
  valueHours: number
  capturedAt: string
  source: MeterReadingSource
  provenance?: string | null
  quality?: string | null
  operatorId?: string | null
  isEstimated: boolean
  idempotencyKey?: string | null
  createdAt: string
}

export interface CreateOperationRequest {
  farmId: string
  equipmentId: string
  openingInspectionId?: string
}

export interface CreateMeterReadingRequest {
  equipmentId: string
  valueHours: number
  capturedAt: string
  source?: MeterReadingSource
  operationId?: string
  quality?: string
  isEstimated?: boolean
}

export interface OperationListParams extends PaginationParams {
  farmId?: string
  equipmentId?: string
  status?: OperationStatus
}

export interface MeterReadingListParams extends PaginationParams {
  equipmentId?: string
  operationId?: string
}

export interface FinishOperationRequest {
  finalMeterReading?: number
}

export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL'
export type AlertType = 'TELEMETRY' | 'CLIMATE' | 'HYDRIC' | 'GEOFENCE' | 'SYSTEM'
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'

export interface OperationalAlert {
  id: string
  farmId: string | null
  equipmentId: string | null
  operationId: string | null
  severity: AlertSeverity
  type: AlertType
  title: string
  detail: string | null
  action: string | null
  status: AlertStatus
  occurredAt: string
  replayId: string | null
  source: string
  provenance: string | null
}

export interface AlertListParams extends PaginationParams {
  farmId?: string
  equipmentId?: string
  status?: AlertStatus
}

export interface Equipment {
  id: string
  name: string
  type?: string
  make: string
  model: string
  serialNumber: string
  fabricationYear?: number
  totalOperatingHours?: number
  operationModeDefault?: OperationMode
  status: EquipmentStatus
  currentFarmId?: string
  /**
   * Perfil do ativo já gerado (`equipment.current_profile_id != null` no serializer).
   * Decidido pelo backend na linha; o cliente NUNCA infere por 404 do profile.
   */
  hasProfile: boolean
  /** Quantidade de vistorias capturadas pelo usuário atual neste equipamento. */
  myInspectionCount: number
  /**
   * Evidência LATERAL_VIEW mais recente (para miniatura) resolvida pelo servidor.
   * Evita o cliente varrer vistorias só para achar a foto.
   */
  latestLateralEvidenceId?: string | null
}

export interface CreateEquipmentRequest {
  name: string
  type?: string
  make: string
  model: string
  serialNumber: string
  fabricationYear?: number
  totalOperatingHours?: number
  operationModeDefault?: OperationMode
  currentFarmId: string
}

/** Edição de identificação (só `NEEDS_INITIAL_INSPECTION`); `totalOperatingHours: null` limpa o horímetro. */
export type UpdateEquipmentRequest = Partial<
  Pick<CreateEquipmentRequest, 'name' | 'type' | 'make' | 'model' | 'serialNumber' | 'fabricationYear'>
> & { totalOperatingHours?: number | null }

/** Item do lote: igual a `CreateEquipmentRequest`, sem fazenda (vai no envelope). */
export type CreateEquipmentBatchItem = Omit<CreateEquipmentRequest, 'currentFarmId'>

export interface CreateEquipmentBatchRequest {
  farmId: string
  items: CreateEquipmentBatchItem[]
}

export type EquipmentBatchFailureCode = 'INVALID' | 'DUPLICATE_IN_BATCH' | 'DUPLICATE_SERIAL' | 'INTERNAL'

/** Resultado por linha; `index` é a posição (0-based) no array enviado. */
export type EquipmentBatchRowResult =
  | { index: number; status: 'CREATED'; id: string }
  | { index: number; status: 'FAILED'; code: EquipmentBatchFailureCode; message: string }

export interface EquipmentBatchResult {
  total: number
  created: number
  failed: number
  results: EquipmentBatchRowResult[]
}

/**
 * Perfil do equipamento (API, ADR-0002) — veredito do ativo consolidado pelo Gemini (C1).
 * `assetScore` NUNCA é `riskScore` nem `profile_score`.
 */
export interface EquipmentProfile {
  equipmentId: string
  /** Schema/rubrica do perfil (ex.: 'perfil-v1') — C10. */
  profileVersion?: string
  assetScore: number
  assetClassification: Classification
  trend: Trend
  trendBasis?: string
  axisSummary?: {
    physical_condition: AxisSummaryEntry
    operational_compliance: AxisSummaryEntry
    context: AxisSummaryEntry
  }
  /** Conformidade do perfil (DTO REST) — camelCase conforme `serializeEquipmentProfile`. */
  compliance?: {
    consistent: boolean
    consistentAxis: string[]
    inconsistentAxis: string[]
    observations: string[]
  }
  historyFlags?: HistoryFlag[]
  /** Elegibilidade do Selo (recomendação do ativo) — propriedade do perfil (C12/ADR-0002). */
  seal: {
    eligible: boolean
    reason?: string
    blockingFlags?: string[]
  }
  awaitingReview: boolean
  recommendation?: string
  aiConfidence: number
  needsHumanReview: boolean
  window: {
    includedCount: number
    minAt: string
    maxAt: string
    pendingReviewCount: number
  }
  /** Certificado vigente (se houver) — distinto do bloco `seal` (recomendação). */
  currentSeal?: {
    id: string
    status: SealStatus
    validUntil?: string
    /** S2b: aviso de vencimento (≤30d / ≤60d) — sinal de estado, opcional. */
    expiryWarning?: SealExpiryWarning
  } | null
  generatedAt: string
}

export interface EquipmentTelemetryAggregate {
  equipmentId: string
  period: { from: string; to: string }
  distanceKm: number | null
  durationMinutes: number | null
  averageSpeedKmh: number | null
  maximumSpeedKmh: number | null
  drivingEventCount: number | null
  speedAlertCount: number | null
  harshEventCount: number | null
  coveragePercent: number | null
  provenance: {
    source: 'oracle_legacy_telemetry'
    sourceType: 'real_anonymized_external' | 'synthetic' | 'app_captured' | 'derived'
    capturedAt: string | null
    period: { from: string; to: string }
    anonymized: boolean
    replay: boolean
    quality: 'GOOD' | 'DEGRADED' | 'UNKNOWN'
    mappingStatus: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CONFLICT'
    geographicGranularity: 'ROUTE_AGGREGATE' | 'MUNICIPALITY' | 'STATE' | 'EXACT_COORDINATE'
  }
}

export type EquipmentTelemetryResponse =
  | { available: true; aggregate: EquipmentTelemetryAggregate }
  | {
      available: false
      status: 'MAPPING_PENDING' | 'SOURCE_UNAVAILABLE' | 'NO_DATA'
      message: string
      provenance: {
        source: 'oracle_legacy_telemetry'
        mappingStatus: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CONFLICT'
        geographicGranularity: 'ROUTE_AGGREGATE' | 'MUNICIPALITY' | 'STATE' | 'EXACT_COORDINATE'
      }
    }

export interface Farm {
  id: string
  /** Organização dona da fazenda; agrupa a frota por cliente na visão do revisor (S4). */
  organizationId?: string
  name: string
  city: string
  uf: string
  region?: string
  cep?: string
  lat?: number
  lng?: number
  /** Cultura principal da fazenda (nome ZARC/MAPA), usada pra cruzar com o calendário de safra. */
  cropType?: string
  active?: boolean
  /** Cerca operacional vigente (embutida na lista para evitar 1 GET por fazenda). */
  hasGeofence?: boolean
  geofenceVersion?: number | null
}

export interface CreateFarmRequest {
  name: string
  city: string
  uf: string
  region?: string
  cep?: string
  lat?: number
  lng?: number
  cropType?: string
}

export interface ReviewerDecisionRequest {
  inspectionId: string
  decision: ReviewerDecisionType
  /** Obrigatório quando `decision` é `REJECTED` ou `RE_INSPECTION_REQUESTED`. */
  comments?: string
  evidenceReviewed?: string[]
}

export interface ReviewerDecision {
  id: string
  inspectionId: string
  reviewerId: string
  decision: ReviewerDecisionType
  comments?: string
  evidenceReviewed?: string[]
  decidedAt: string
}

export interface ReviewerAssignmentRequest {
  reviewerUserId: string
  scopeType: ScopeType
  farmId?: string | null
  /** PORTFOLIO referencia a org cliente (FARM/COOPERATIVA) de onde vêm as fazendas do escopo. */
  portfolioOrgId?: string | null
  equipmentId?: string | null
  status?: 'ACTIVE' | 'ARCHIVED'
}

export interface Seal {
  id: string
  equipmentId: string
  inspectionId?: string
  status: SealStatus
  emittedAt?: string
  /** `occurred_at` da vistoria + 12m (C4/D2) — não a data de emissão. */
  validUntil?: string
  revocationReason?: string | null
  revokedAt?: string | null
}

export interface PortfolioItem {
  inspectionId: string
  /** Status do pipeline da vistoria (C8) — honestidade da fila: o revisor vê o estado real. */
  status?: InspectionStatus
  equipment?: {
    id: string
    make: string
    model: string
    serialMasked: string
    farmCity?: string
    farmUf?: string
  }
  riskScore?: number
  classification?: Classification
  needsHumanReview?: boolean
  divergence?: string[]
  /** Falhas críticas DECLARADAS no checklist (is_critical_failure do catálogo). */
  criticalFailuresCount?: number
  aiConfidence?: number
  submittedAt?: string
}

/** Paginação padrão de listagens (api-contract §6). */
export interface Page<T> {
  data: T[]
  page: number
  pageSize: number
  total: number
  hasMore: boolean
}

/**
 * Dossiê de Saúde público (LGPD-filtrado, C13). Expõe SOMENTE campos não
 * quase-identificantes. NÃO expõe serial (nem mascarado), cidade/região, GPS,
 * nome de operador ou as demais fotos. Exceção estreita (B-1): a foto
 * `LATERAL_VIEW` mais recente é servida pela rota `/photo` do próprio dossiê e
 * anunciada só por `photoAvailable`.
 */
export interface DossierPublic {
  equipment: {
    make: string
    model: string
    fabricationYear: number
    totalOperatingHours?: number
  }
  profile: {
    assetScore?: number
    assetClassification?: Classification
    trend?: Trend
    seal?: {
      status: SealStatus
      reason: SealReason
      validUntil?: string
    }
  }
  inspections?: Array<{
    date: string
    operationMode: OperationMode
    classification: Classification
    riskScore: number
    sealDecision?: string
  }>
  /**
   * B-1: existe evidência LATERAL_VIEW pública do ativo. A imagem é servida por
   * `GET /api/public/dossiers/:token/photo` (o token é a credencial). Nunca há URL
   * assinada nem bytes no JSON.
   */
  photoAvailable?: boolean
  disclaimer: string
}

/**
 * Query do calendário de análises (P0) — espelho de `CalendarPeriodParams` do servidor.
 * `from`/`to` delimitam o período; a base de data é `occurredAt` (C4). O frontend NUNCA
 * agrega — recebe eventos crus e qualquer agregação é responsabilidade do backend (P1).
 */
export interface CalendarPeriodParams {
  from: string
  to: string
  farmId?: string
  equipmentId?: string
  page?: number
  pageSize?: number
}

/**
 * Evento do calendário de análises (P0) — espelho de `CalendarEvent` do servidor.
 * `riskScore` é o score de VISTORIA (evento, do score_snapshots); `assetScore` do perfil
 * NÃO vive aqui (C1). `status` formata via `INSPECTION_STATUS_META`.
 */
export interface CalendarEvent {
  inspectionId: string
  /** Base de data do calendário (C4) — timestamp local do device ao concluir o wizard. */
  occurredAt: string
  equipmentId: string
  farmId: string
  status: InspectionStatus
  /** Score de VISTORIA (evento, 0–100) — NUNCA `assetScore` (perfil, C1). */
  riskScore: number
  classification: Classification
  /** Falha crítica declarada no checklist (fato binário do snapshot). */
  criticalFailuresCount: number
  needsHumanReview: boolean
}

/** Resumo de analytics por período — totais e média vindos de `score_snapshots` (NUNCA recalculado no cliente). */
export interface AnalyticsSummary {
  period: { from: string; to: string }
  totalInspections: number
  activeSeals: number
  /** Média do riskScore de VISTORIA sobre os snapshots do escopo/período (0–100). */
  avgRiskScore: number | null
  avgClassification: Classification | null
  /** Distribuição por classificação (BAIXO/MODERADO/ALTO/CRITICO). */
  byClassification: Record<Classification, number>
  /** Média por fazenda. */
  byFarm: Array<{ farmId: string; count: number; avgRiskScore: number | null }>
  /** Média por equipamento. */
  byEquipment: Array<{ equipmentId: string; count: number; avgRiskScore: number | null }>
}

export interface FleetEvolutionDriver {
  equipmentId: string
  make: string
  model: string
  averageRiskScore: number
  deltaFromMean: number
  direction: 'ABOVE' | 'BELOW'
  inspectionCount: number
}

export interface FleetEvolutionPoint {
  at: string
  averageRiskScore: number
  equipmentCount: number
  inspectionCount: number
  outliers: FleetEvolutionDriver[]
}

export interface FleetEvolution {
  period: { from: string; to: string }
  /** Média das médias mensais por equipamento no período. Cada equipamento pesa uma vez por mês. */
  averageRiskScore: number | null
  equipmentCount: number
  inspectionCount: number
  points: FleetEvolutionPoint[]
}

/** Ponto da série temporal do perfil do ativo (1 por snapshot de perfil). */
export interface EquipmentEvolutionPoint {
  /** Timestamp do perfil (equipment_profiles.created_at). */
  at: string
  /** Score do ATIVO (perfil) — NUNCA `riskScore` de evento (C1). */
  assetScore: number
  assetClassification: Classification
  trend: Trend
  sealEligible: boolean
}

/** Série temporal do perfil do ativo. */
export interface EquipmentEvolution {
  equipmentId: string
  current?: {
    assetScore: number
    assetClassification: Classification
    trend: Trend
  }
  points: EquipmentEvolutionPoint[]
}

/** Selo ACTIVE prestes a expirar (UI de vencimentos). */
export interface ExpiringSeal {
  sealId: string
  equipmentId: string
  make: string
  model: string
  serialMasked: string
  validUntil: string
  daysToExpiry: number
}

/** Query do resumo de analytics por período (escopo opcional por fazenda). */
export interface AnalyticsSummaryParams {
  from?: string
  to?: string
  farmId?: string
}

/** Query dos selos a expirar. */
export interface SealsExpiringParams {
  days?: number
  farmId?: string
}

/** Agregação por fazenda no portfólio do analista (P0.5). */
export interface AnalystPortfolioFarmAgg {
  farmId: string
  farmName: string
  equipmentCount: number
  inspectionCount: number
  avgRiskScore: number | null
}

/** Distribuição por classificação no portfólio do analista (P0.5). */
export interface AnalystPortfolioDistribution {
  classification: Classification
  count: number
}

/** Leitura por ativo para priorizaÃ§Ã£o do reviewer (P0.6). */
export interface AnalystPortfolioEquipment {
  /** Fazenda atual do ativo, enquanto os contadores respeitam o recorte filtrado. */
  equipmentId: string
  farmId: string
  farmName: string
  make: string
  model: string
  serialMasked: string
  inspectionCount: number
  pendingReviewCount: number
  highRiskInspectionCount: number
  divergenceCount: number
  avgRiskScore: number | null
  /** Última vistoria dentro do recorte filtrado. */
  latestInspectionAt: string | null
  latestRiskScore: number | null
  latestClassification: Classification | null
  latestStatus: InspectionStatus | null
  assetScore: number | null
  assetClassification: Classification | null
  trend: Trend | null
  sealStatus: SealStatus | null
  sealValidUntil: string | null
}

/** Portfólio do analista — agregações escopadas pela org da atribuição (P0.5). */
export interface AnalystPortfolio {
  summary: {
    equipmentCount: number
    inspectionCount: number
    avgRiskScore: number | null
    activeSeals: number
    pendingReviewCount: number
    alertCount: number
    highRiskEquipmentCount: number
    equipmentWithProfileCount: number
  }
  byFarm: AnalystPortfolioFarmAgg[]
  distribution: AnalystPortfolioDistribution[]
  byEquipment: AnalystPortfolioEquipment[]
}

export interface AnalystPortfolioOverviewFarm {
  farmId: string
  farmName: string
  equipmentCount: number
  equipmentWithProfileCount: number
  activeSealCount: number
  inspectionCount: number
  avgRiskScore: number | null
  avgAssetScore: number | null
  coverageRate: number
}

export interface AnalystPortfolioOverviewAttention {
  equipmentId: string
  farmId: string
  farmName: string
  make: string
  model: string
  latestRiskScore: number | null
  assetScore: number | null
  latestClassification: Classification | null
  assetClassification: Classification | null
  trend: Trend | null
  pendingReviewCount: number
  highRiskInspectionCount: number
  divergenceCount: number
}

export interface AnalystPortfolioOverview {
  period: { from: string; to: string }
  scope: {
    farmCount: number
    equipmentCount: number
    equipmentWithProfileCount: number
    activeSealCount: number
  }
  metrics: {
    inspectionCount: number
    avgRiskScore: number | null
    pendingReviewCount: number
    alertCount: number
    highRiskEquipmentCount: number
  }
  coverage: {
    profileRate: number
    sealRate: number
  }
  evolution: FleetEvolution
  profileDistribution: Array<AnalystPortfolioDistribution & { averageScore: number | null }>
  byFarm: AnalystPortfolioOverviewFarm[]
  attention: AnalystPortfolioOverviewAttention[]
}

/** Query do portfólio do analista — espelho de `reviewerPortfolioQuerySchema` (P0.5). */
export interface AnalystPortfolioParams {
  farmId?: string
  riskRange?: string
  operationMode?: OperationMode
  q?: string
}

export interface AnalystPortfolioOverviewParams {
  from?: string
  to?: string
  farmId?: string
  operationMode?: OperationMode
}

// ---------------------------------------------------------------------------
// §2 — DTOs específicos do cliente (não estão em server/src/types/contracts.ts)
// ---------------------------------------------------------------------------

/** Allowlist de content-type de foto (api-contract §8.1). */
export type ContentType = 'image/jpeg' | 'image/webp' | 'image/png' | 'image/heic'

/** POST /api/evidence/sign-upload — pede o presigned PUT. */
export interface SignUploadRequest {
  slot: EvidenceSlot
  contentType: ContentType
  sizeBytes: number
  inspectionId?: string | null
}

/** Resposta 201 de sign-upload — presigned PUT direto ao S3 (~5min). */
export interface SignUploadResponse {
  uploadId: string
  s3Key: string
  presignedUrl: string
  expiresInSeconds: number
  headers: Record<string, string>
}

/** POST /api/evidence/confirm — confirma a evidência após o PUT no S3. */
export interface ConfirmUploadRequest {
  uploadId: string
  inspectionId?: string | null
  slot: EvidenceSlot
  sha256: string
  sizeBytes: number
  sidecar: SidecarJson
}

/** GET /api/evidence/:id/signed-url — URL assinada para visualização (60s–10min). */
export interface SignedUrlResponse {
  url: string
  expiresInSeconds: number
}

/** GET /api/health — sonda de conectividade (público). */
export interface HealthResponse {
  ok: boolean
  service: string
  ts: string
}

/** Stats do portfólio do revisor (api-contract §10.3). */
export interface PortfolioStats {
  total: number
  pendingReview: number
  activeSeals: number
  alerts: number
}

/** GET /api/reviewer/portfolio — Page<PortfolioItem> + stats. */
export interface PortfolioResponse extends Page<PortfolioItem> {
  stats: PortfolioStats
}

/** Resposta 201 de `POST /api/reviewer/decisions` — `sealToken`/`sealId` presentes em APPROVED_SEAL. */
export interface ReviewerDecisionResponse extends ReviewerDecision {
  sealToken?: string
  sealId?: string
}

/** Resposta 201 de `POST /api/reviewer/assignments`. */
export interface ReviewerAssignmentResponse {
  id: string
  reviewerUserId: string
  scopeType: ScopeType
  farmId?: string | null
  equipmentId?: string | null
  status: 'ACTIVE' | 'ARCHIVED'
}

/** GET /api/admin/overview — stats + health de workers/fila. */
export interface AdminOverview {
  counts: {
    inspections: number
    pendingReview: number
    evidenceAssets: number
    equipment: number
    equipmentProfiles: number
    seals: number
  }
  /** Contagem real de evidências por status da análise (S-C/C3). */
  evidenceByStatus: {
    queued: number
    failed: number
    done: number
  }
  workers: {
    pipeline: string
    evidenceAnalysis: string
  }
  ts: string
}

/** Linha de `GET /api/admin/logs` (audit_log). */
export interface AdminLogEntry {
  id: string
  entityType?: string | null
  entityId?: string | null
  actorId?: string | null
  action: string
  requestId?: string | null
  occurredAt: string
  after?: unknown
  before?: unknown
}

/** POST /api/admin/evidence/:id/reprocess — re-enfileira evidência FAILED. */
export interface ReprocessResponse {
  id: string
  status: EvidenceStatus
}

/** POST /api/admin/orgs — bootstrap de org + membership OWNER (fluxo de demo). */
export interface AdminCreateOrgRequest {
  type: 'SOMPO' | 'FARM' | 'COOPERATIVA'
  name: string
  cnpj: string
  ownerClerkId?: string
}

export interface AdminCreateOrgResponse {
  id: string
  type: 'SOMPO' | 'FARM' | 'COOPERATIVA'
  name: string
  cnpj: string
  status: string
  ownerMembershipId: string | null
}

// --- S16 — gestão de clientes/orgs (GH #17) ---

export type OrgType = 'SOMPO' | 'FARM' | 'COOPERATIVA'
export type MembershipRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER'
export type MembershipStatus = 'INVITED' | 'ACTIVE' | 'REMOVED'

/** Linha de `GET /api/admin/orgs` — org + contagens de escopo. */
export interface AdminOrgListItem {
  id: string
  type: OrgType
  name: string
  cnpj: string
  status: string
  createdAt: string
  counts: { farms: number; equipment: number; members: number }
}

export interface AdminOrgListParams extends PaginationParams {
  type?: OrgType
}

/** Usuário espelhado (tabela `users`) — alvo de atribuição no console. */
export interface AdminUserItem {
  id: string
  clerkId: string
  email: string
  name: string
  platformRole: string
  active: boolean
  createdAt: string
}

export interface AdminUsersParams extends PaginationParams {
  q?: string
}

/** Linha de `GET /api/admin/seals` — selo + equipamento (make/model) para o console revogar (Fase 2). */
export interface AdminSealListItem {
  id: string
  equipment: {
    id: string
    make: string
    model: string
    serialMasked: string
  }
  status: SealStatus
  issuedBy?: string
  emittedAt?: string | null
  validUntil?: string | null
  revocationReason?: string | null
  revokedAt?: string | null
  revokedBy?: string | null
}

export interface AdminSealsParams extends PaginationParams {
  status?: SealStatus
}

/** Membro de uma organização — `GET /api/admin/orgs/:id`. */
export interface AdminOrgMember {
  id: string
  role: MembershipRole | 'REVIEWER'
  status: MembershipStatus
  createdAt: string
  user: { id: string; clerkId: string; email: string; name: string }
}

/** Detalhe da organização: membros + fazendas. */
export interface AdminOrgDetail {
  id: string
  type: OrgType
  name: string
  cnpj: string
  status: string
  createdAt: string
  members: AdminOrgMember[]
  farms: Array<{ id: string; name: string; city: string; uf: string; active: boolean }>
}

/** POST /api/admin/orgs/:id/members — atribui usuário existente à org. */
export interface AdminAddOrgMemberRequest {
  userId?: string
  email?: string
  role: MembershipRole
}

export interface AdminAddOrgMemberResponse {
  id: string
  organizationId: string
  role: MembershipRole
  status: MembershipStatus
  createdAt: string
  user: { id: string; clerkId: string; email: string; name: string }
}

/** PATCH /api/admin/orgs/:id/members/:membershipId — muda role e/ou status. */
export interface AdminUpdateOrgMemberRequest {
  role?: MembershipRole
  status?: MembershipStatus
}

export interface AdminUpdateOrgMemberResponse {
  id: string
  organizationId: string
  role: MembershipRole
  status: MembershipStatus
}

/** POST /api/seals/:id/revoke — gatilho de fraude confirmada (motivo obrigatório). */
export interface SealRevokeRequest {
  reason: string
}

export interface SealRevokeResponse {
  id: string
  status: SealStatus
}

/** POST /api/seals/:id/reissue — novo token do QR (o token cru aparece uma vez). */
export interface SealReissueResponse {
  id: string
  token: string
  validUntil: string | null
}

/** GET /api/public-key — chave Ed25519 pública (JWKS) para não-repúdio do selo. */
export interface PublicKeyResponse {
  keys: JsonWebKey[]
}

// --- Onboarding autosserviço e papeis (ADR-0006) ---------------------------

/** Role de plataforma (claim `public_metadata.role`). Espelho de `src/lib/roles.ts`. */
export type PlatformRole = 'RURAL_USER' | 'FIELD_OPERATOR' | 'SOMPO_REVIEWER' | 'DATA_ADMIN_DEMO'

/** Papéis que podem ser pedidos no onboarding; produtor rural é autosserviço. */
export type RequestableRole = 'FIELD_OPERATOR' | 'SOMPO_REVIEWER' | 'DATA_ADMIN_DEMO'

export type OnboardingState = 'NEEDS_ROLE' | 'AWAITING_ROLE_APPROVAL' | 'NEEDS_FARM' | 'READY'

/** GET /api/onboarding/status — única fonte de verdade de "estou onboardado?". */
export interface OnboardingStatus {
  state: OnboardingState
  role: PlatformRole | null
  organizationId: string | null
  organizationName: string | null
  farmsCount: number
  pendingRoleRequest: {
    id: string
    requestedRole: RequestableRole
    requestedAt: string
    note?: string | null
  } | null
}

/** POST /api/onboarding/bootstrap — idempotente; cria org FARM + membership OWNER. */
export interface OnboardingBootstrapResponse {
  organizationId: string
  organizationName: string
  created: boolean
  role: 'RURAL_USER'
}

/** POST /api/onboarding/role-requests — pedido PENDING para papéis com aprovação. */
export interface RoleRequestResponse {
  id: string
  requestedRole: RequestableRole
  status: 'PENDING'
  requestedAt: string
  created: boolean
}

/** Linha de `GET /api/admin/role-requests` — pedido + usuário espelhado. */
export interface AdminRoleRequestItem {
  id: string
  requestedRole: RequestableRole
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  note?: string | null
  requestedAt: string
  decidedAt?: string | null
  decidedBy?: string | null
  decisionNote?: string | null
  userId: string
  userName: string
  /** Pode ser nulo: instâncias Clerk sem identificador de e-mail (ver ADR-0006). */
  userEmail: string | null
  clerkId: string
}

export interface AdminRoleRequestListParams extends PaginationParams {
  status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'
}

export interface AdminRoleRequestDecisionRequest {
  decision: 'APPROVE' | 'REJECT'
  note?: string
}

export interface AdminRoleRequestDecisionResponse {
  id: string
  requestedRole: RequestableRole
  status: 'APPROVED' | 'REJECTED'
  decidedAt: string
  decidedBy: string | null
  decisionNote: string | null
}

// ---------------------------------------------------------------------------
// §3 — Parâmetros de query (api-contract §6 + schemas de query por rota)
// ---------------------------------------------------------------------------

export interface PaginationParams {
  page?: number
  pageSize?: number
}

export interface InspectionListParams extends PaginationParams {
  status?: InspectionStatus
  farmId?: string
  equipmentId?: string
  from?: string
  to?: string
}

export interface EquipmentListParams extends PaginationParams {
  farmId?: string
  status?: EquipmentStatus
  q?: string
}

export interface TelemetryWindowParams {
  from?: string
  to?: string
}

export interface PortfolioParams extends PaginationParams {
  farmId?: string
  riskRange?: string
  operationMode?: OperationMode
  q?: string
}

export interface AdminLogsParams extends PaginationParams {
  entityType?: string
  entityId?: string
  actorId?: string
  action?: string
}

// ---------------------------------------------------------------------------
// §4 — Envelope de erro (api-contract §4)
// ---------------------------------------------------------------------------

/** Códigos canônicos do contrato de erro. */
export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'ROLE_FORBIDDEN',
  'SCOPE_FORBIDDEN',
  'NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'STATE_CONFLICT',
  'EVIDENCE_NOT_READY',
  'FACT_VETO',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

/** Códigos client-side (não vêm do servidor). */
export type ClientErrorCode = 'NETWORK_ERROR' | 'TIMEOUT'

export interface ApiErrorDetail {
  field?: string
  issue: string
}

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode
    message: string
    details?: ApiErrorDetail[]
    requestId?: string
  }
}

/** Erro tipado do cliente — carrega o envelope do contrato + status HTTP. */
export class ApiError extends Error {
  readonly code: ApiErrorCode | ClientErrorCode
  readonly status: number
  readonly details?: ApiErrorDetail[]
  readonly requestId?: string
  readonly retryAfterMs?: number

  constructor(options: {
    code: ApiErrorCode | ClientErrorCode
    message: string
    status: number
    details?: ApiErrorDetail[]
    requestId?: string
    retryAfterMs?: number
    cause?: unknown
  }) {
    super(options.message, { cause: options.cause })
    this.name = 'ApiError'
    this.code = options.code
    this.status = options.status
    this.details = options.details
    this.requestId = options.requestId
    this.retryAfterMs = options.retryAfterMs
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError
}

// ---------------------------------------------------------------------------
// §5 — Núcleo de transporte (timeout + retry + token Bearer)
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_RETRIES = 3
const RETRY_BASE_MS = 300
const MAX_BACKOFF_MS = 5_000

/** Origin do backend — configurada em `.env.local` (`VITE_API_BASE_URL`). */
const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000'

type QueryParams = Record<string, string | number | boolean | undefined | null>
type Method = 'GET' | 'POST' | 'PATCH'

interface RequestOptions {
  method?: Method
  query?: QueryParams
  body?: unknown
  headers?: Record<string, string>
  /** `false` para rotas públicas (dossiê, health, public-key) — não injeta Authorization. */
  auth?: boolean
  timeoutMs?: number
  /** Header `Idempotency-Key` (POSTs idempotentes — api-contract §3). */
  idempotencyKey?: string
}

/** Fornece o token de sessão do Clerk no momento da chamada (`useAuth().getToken()`). */
export type ApiTokenProvider = () => Promise<string | null>

let tokenProvider: ApiTokenProvider | null = null

/** Compartilha somente GETs concorrentes; nunca mantém uma resposta stale. */
const pendingGetRequests = new Map<string, Promise<unknown>>()

/** Registra o provider do token Bearer. Chamado pelo `ApiBootstrap` (App.tsx). */
export function setApiTokenProvider(provider: ApiTokenProvider | null): void {
  tokenProvider = provider
}

function toQueryString(params?: QueryParams): string {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get('Retry-After')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 30_000)
  return undefined
}

function backoffMs(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs != null) return retryAfterMs
  return Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS)
}

function codeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return 'VALIDATION_ERROR'
    case 401:
      return 'UNAUTHORIZED'
    case 403:
      return 'ROLE_FORBIDDEN'
    case 404:
      return 'NOT_FOUND'
    case 409:
      return 'STATE_CONFLICT'
    case 422:
      return 'EVIDENCE_NOT_READY'
    case 429:
      return 'RATE_LIMITED'
    default:
      return 'INTERNAL_ERROR'
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  let envelope: ApiErrorEnvelope | undefined
  try {
    const parsed = (await res.json()) as ApiErrorEnvelope
    if (parsed && parsed.error && typeof parsed.error.message === 'string') envelope = parsed
  } catch {
    // Corpo não-JSON — cai no fallback abaixo.
  }
  const code = envelope?.error.code ?? codeForStatus(res.status)
  return new ApiError({
    code,
    message: envelope?.error.message ?? `Falha na requisição (HTTP ${res.status})`,
    status: res.status,
    details: envelope?.error.details,
    requestId: envelope?.error.requestId ?? res.headers.get('X-Request-Id') ?? undefined,
    retryAfterMs: parseRetryAfter(res),
  })
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError({
        code: 'TIMEOUT',
        message: 'Tempo limite da requisição excedido. Verifique sua conexão.',
        status: 0,
        cause: err,
      })
    }
    throw new ApiError({
      code: 'NETWORK_ERROR',
      message: 'Falha de rede. Verifique sua conexão.',
      status: 0,
      cause: err,
    })
  } finally {
    clearTimeout(timer)
  }
}

async function executeRequest<T>(path: string, options: RequestOptions = {}, initialToken?: string | null): Promise<T> {
  const {
    method = 'GET',
    query,
    body,
    headers,
    auth = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    idempotencyKey,
  } = options

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let token = attempt === 0 && initialToken !== undefined
      ? initialToken
      : auth ? ((await tokenProvider?.()) ?? null) : null

    const reqHeaders: Record<string, string> = {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      ...headers,
    }
    if (token) reqHeaders['Authorization'] = `Bearer ${token}`

    const res = await fetchWithTimeout(
      `${API_BASE_URL}${path}${toQueryString(query)}`,
      {
        method,
        headers: reqHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      timeoutMs,
    )

    if (res.ok) {
      if (res.status === 204) return undefined as T
      return (await res.json()) as T
    }

    const retryAfterMs = parseRetryAfter(res)
    const retryable = res.status === 429 || res.status >= 500

    // Robustez pós-reboot/transição de sessão: logo após o sign-in (ou após um
    // reboot em que o ClerkJS está re-hidratando a sessão via localStorage),
    // `getToken()` pode retornar `undefined` na primeira tentativa — a chamada
    // sai sem `Authorization` e o backend responde 401. Aqui forçamos um token
    // fresco (bypass de cache) e refazemos a chamada UMA vez antes de propagar.
    // Mesmo que o retry gere um novo 401 (ex.: role ausente), nós o propagamos
    // sem loop infinito.
    const retryTokenProvider = tokenProvider
    const tokenRetried =
      attempt === 0 && auth && res.status === 401 && retryTokenProvider != null

    if (tokenRetried) {
      token = await retryTokenProvider()
      if (token) {
        reqHeaders['Authorization'] = `Bearer ${token}`
        const retryRes = await fetchWithTimeout(
          `${API_BASE_URL}${path}${toQueryString(query)}`,
          {
            method,
            headers: reqHeaders,
            body: body !== undefined ? JSON.stringify(body) : undefined,
          },
          timeoutMs,
        )
        if (retryRes.ok) {
          if (retryRes.status === 204) return undefined as T
          return (await retryRes.json()) as T
        }
        throw await toApiError(retryRes)
      }
    }

    if (retryable && attempt < MAX_RETRIES) {
      await delay(backoffMs(attempt + 1, retryAfterMs))
      continue
    }
    throw await toApiError(res)
  }

  // Inalcançável — TS não sabe que o `throw` acima sempre sai do loop.
  throw new ApiError({
    code: 'INTERNAL_ERROR',
    message: 'Requisição falhou após tentativas de retry.',
    status: 0,
  })
}

// ---------------------------------------------------------------------------
// §6 — apiClient (singleton) — métodos por domínio
// ---------------------------------------------------------------------------

function getRequestKey(url: string, token: string | null, options: RequestOptions): string {
  const headers = Object.entries(options.headers ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}:${value}`)
    .join('\n')
  const body = options.body === undefined ? '' : JSON.stringify(options.body)
  return `${url}|${token ?? 'anonymous'}|${options.timeoutMs ?? DEFAULT_TIMEOUT_MS}|${headers}|${body}`
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  if (method !== 'GET') return executeRequest<T>(path, options)

  const url = `${API_BASE_URL}${path}${toQueryString(options.query)}`
  const token = options.auth === false ? null : ((await tokenProvider?.()) ?? null)
  const key = getRequestKey(url, token, options)
  const pending = pendingGetRequests.get(key)
  if (pending) return pending as Promise<T>

  const next = executeRequest<T>(path, options, token)
  pendingGetRequests.set(key, next)
  const clear = () => {
    if (pendingGetRequests.get(key) === next) pendingGetRequests.delete(key)
  }
  void next.then(clear, clear)
  return next
}

export const apiClient = {
  /** GET /api/health — público, sonda de conectividade. */
  health: {
    get: () => request<HealthResponse>('/api/health', { auth: false }),
  },

  /** Rotas de evidência (fotos) — api-contract §8. Fotos nunca em JSON. */
  evidence: {
    /** POST /api/evidence/sign-upload → presigned PUT (201). Idempotency-Key opcional. */
    signUpload: (body: SignUploadRequest, opts?: { idempotencyKey?: string }) =>
      request<SignUploadResponse>('/api/evidence/sign-upload', {
        method: 'POST',
        body,
        idempotencyKey: opts?.idempotencyKey,
      }),
    /** POST /api/evidence/confirm → EvidenceAsset (200 idempotente por uploadId). */
    confirm: (body: ConfirmUploadRequest) =>
      request<EvidenceAsset>('/api/evidence/confirm', { method: 'POST', body }),
    /** GET /api/evidence/:id — status e resumo da análise. */
    get: (id: string) => request<EvidenceAsset>(`/api/evidence/${id}`),
    /** GET /api/evidence/:id/signed-url — URL assinada para visualização. */
    signedUrl: (id: string) => request<SignedUrlResponse>(`/api/evidence/${id}/signed-url`),
    /**
     * POST /api/evidence/signed-urls — lote de URLs assinadas (1 a 50 ids).
     * Itens fora do escopo ou inexistentes são omitidos da resposta.
     */
    signedUrls: (ids: string[]) =>
      request<{ urls: Record<string, string> }>('/api/evidence/signed-urls', {
        method: 'POST',
        body: { ids },
      }),
  },

  /** Rotas de vistorias — api-contract §9. */
  inspections: {
    /**
     * POST /api/inspections — somente evidência bruta. Idempotente por
     * `clientRequestId` (header `Idempotency-Key` = clientRequestId).
     */
    create: (body: CreateInspectionRequest) =>
      request<Inspection>('/api/inspections', {
        method: 'POST',
        body,
        idempotencyKey: body.clientRequestId,
      }),
    /** GET /api/inspections — histórico do operador (própria). */
    list: (params: InspectionListParams = {}) =>
      request<Page<Inspection>>('/api/inspections', { query: { ...params } }),
    /** GET /api/inspections/:id — inspeção completa (dono ou assignment). */
    get: (id: string) => request<Inspection>(`/api/inspections/${id}`),
  },

  /** Rotas de equipamento — api-contract §10.1. */
  equipment: {
    /** GET /api/equipment — Page<Equipment> com resumo do perfil. */
    list: (params: EquipmentListParams = {}) =>
      request<Page<Equipment>>('/api/equipment', { query: { ...params } }),
    /** POST /api/equipment — cria ativo (membership OWNER/ADMIN no banco). */
    create: (body: CreateEquipmentRequest) =>
      request<Equipment>('/api/equipment', { method: 'POST', body }),
    /** PATCH /api/equipment/:id — corrige identificação; 409 depois da primeira vistoria. */
    update: (id: string, body: UpdateEquipmentRequest) =>
      request<Equipment>(`/api/equipment/${id}`, { method: 'PATCH', body }),
    /** POST /api/equipment/batch — até 200 ativos numa fazenda; falha parcial por linha (200). */
    createBatch: (body: CreateEquipmentBatchRequest) =>
      request<EquipmentBatchResult>('/api/equipment/batch', { method: 'POST', body }),
    /** GET /api/equipment/:id — detalhe do ativo. */
    get: (id: string) => request<Equipment>(`/api/equipment/${id}`),
    /** GET /api/equipment/:id/inspections — linha do tempo do ativo. */
    inspections: (id: string, params: PaginationParams = {}) =>
      request<Page<Inspection>>(`/api/equipment/${id}/inspections`, { query: { ...params } }),
    /** GET /api/equipment/:id/profile — perfil do equipamento (veredito do ativo, ADR-0002). */
    profile: (id: string) => request<EquipmentProfile>(`/api/equipment/${id}/profile`),
    /**
     * POST /api/equipment/profiles — lote de perfis (1 a 50 ids), escopado no servidor.
     * Troca N GETs por 1 request no carregamento da frota.
     */
    profiles: (ids: string[]) =>
      request<{ profiles: Record<string, EquipmentProfile> }>('/api/equipment/profiles', {
        method: 'POST',
        body: { ids },
      }),
    /** GET /api/equipment/:id/telemetry — agregado Oracle read-only com proveniência. */
    telemetry: (id: string, params: TelemetryWindowParams = {}) =>
      request<EquipmentTelemetryResponse>(`/api/equipment/${id}/telemetry`, { query: { ...params } }),
  },

  /** Rotas de fazendas — api-contract §10.2. */
  farms: {
    /** GET /api/farms — Page<Farm> do escopo. */
    list: (params: PaginationParams = {}) =>
      request<Page<Farm>>('/api/farms', { query: { ...params } }),
    /** POST /api/farms — cria fazenda (membership OWNER/ADMIN). */
    create: (body: CreateFarmRequest) => request<Farm>('/api/farms', { method: 'POST', body }),
  },

  /** Onboarding autosserviço (ADR-0006) — sessão sem role no primeiro acesso. */
  onboarding: {
    /** GET /api/onboarding/status — estado do onboarding do usuário. */
    status: () => request<OnboardingStatus>('/api/onboarding/status'),
    /** POST /api/onboarding/bootstrap — idempotente: org FARM + membership OWNER + claim RURAL_USER. */
    bootstrap: (body: { organizationName?: string } = {}) =>
      request<OnboardingBootstrapResponse>('/api/onboarding/bootstrap', { method: 'POST', body }),
    /** POST /api/onboarding/role-requests — pede um papel com aprovação do admin. */
    requestRole: (body: { requestedRole: RequestableRole; note?: string }) =>
      request<RoleRequestResponse>('/api/onboarding/role-requests', { method: 'POST', body }),
  },

  /** Rotas do SOMPO_REVIEWER / DATA_ADMIN_DEMO — api-contract §10.3. */
  reviewer: {
    /** GET /api/reviewer/portfolio — ranqueado por risco desc; 200 vazio sem assignment. */
    portfolio: (params: PortfolioParams = {}) =>
      request<PortfolioResponse>('/api/reviewer/portfolio', { query: { ...params } }),
    /**
     * POST /api/reviewer/decisions — decisão vinculada à identidade autenticada.
     * `idempotencyKey` (header `Idempotency-Key`) é obrigatório no servidor.
     */
    decide: (body: ReviewerDecisionRequest, idempotencyKey: string) =>
      request<ReviewerDecisionResponse>('/api/reviewer/decisions', {
        method: 'POST',
        body,
        idempotencyKey,
      }),
    /** POST /api/reviewer/assignments — DATA_ADMIN_DEMO. */
    assign: (body: ReviewerAssignmentRequest) =>
      request<ReviewerAssignmentResponse>('/api/reviewer/assignments', { method: 'POST', body }),
  },

  /** Selo (CPC) — api-contract §10.4. */
  seals: {
    /** POST /api/seals/:id/revoke — fraude confirmada / falha crítica (motivo obrigatório). */
    revoke: (id: string, body: SealRevokeRequest) =>
      request<SealRevokeResponse>(`/api/seals/${id}/revoke`, { method: 'POST', body }),
    /**
     * POST /api/seals/:id/reissue — gera um token novo para o QR de um selo ACTIVE.
     * O token anterior deixa de funcionar (rotação). O token cru volta uma única vez.
     */
    reissue: (id: string) => request<SealReissueResponse>(`/api/seals/${id}/reissue`, { method: 'POST' }),
  },

  /** Operação de campo (S3/S4) — Oracle-first. */
  operations: {
    /** POST /api/operations/start — inicia ou recupera o turno do equipamento. */
    begin: (body: CreateOperationRequest, idempotencyKey: string) =>
      request<Operation>('/api/operations/start', { method: 'POST', body, idempotencyKey }),
    /** POST /api/operations — cria a operação START_PENDING (ou vinculada a uma abertura). */
    create: (body: CreateOperationRequest) =>
      request<Operation>('/api/operations', { method: 'POST', body }),
    /** POST /api/operations/:id/start — START_PENDING → ACTIVE. */
    start: (id: string) => request<Operation>(`/api/operations/${id}/start`, { method: 'POST' }),
    /** POST /api/operations/:id/pause — ACTIVE → PAUSED. */
    pause: (id: string, idempotencyKey?: string) => request<Operation>(`/api/operations/${id}/pause`, { method: 'POST', idempotencyKey }),
    /** POST /api/operations/:id/resume — PAUSED → ACTIVE. */
    resume: (id: string, idempotencyKey?: string) => request<Operation>(`/api/operations/${id}/resume`, { method: 'POST', idempotencyKey }),
    /** POST /api/operations/:id/finish — ACTIVE|PAUSED → FINISHED (+ leitura final opcional). */
    finish: (id: string, body: FinishOperationRequest = {}, idempotencyKey?: string) =>
      request<Operation>(`/api/operations/${id}/finish`, { method: 'POST', body, idempotencyKey }),
    /** POST /api/operations/:id/cancel — START_PENDING|ACTIVE|PAUSED → CANCELLED. */
    cancel: (id: string) => request<Operation>(`/api/operations/${id}/cancel`, { method: 'POST' }),
    /** GET /api/operations — lista escopada. */
    list: (params: OperationListParams = {}) =>
      request<Page<Operation>>('/api/operations', { query: { ...params } }),
    /** GET /api/operations/:id — detalhe com eventos + última leitura. */
    get: (id: string) => request<Operation>(`/api/operations/${id}`),
  },

  /** Leituras de horímetro (S4) — Oracle-first. */
  meterReadings: {
    /** POST /api/operations/meter-readings — registra leitura (monotônica por equipamento). */
    create: (body: CreateMeterReadingRequest, idempotencyKey?: string) =>
      request<MeterReading>('/api/operations/meter-readings', { method: 'POST', body, idempotencyKey }),
    /** GET /api/operations/meter-readings — lista escopada. */
    list: (params: MeterReadingListParams = {}) =>
      request<Page<MeterReading>>('/api/operations/meter-readings', { query: { ...params } }),
  },

  /** Contexto climático/hídrico (S6). */
  context: {
    /** POST /api/context/weather — busca e persiste snapshots de clima/hídrico. */
    refresh: (body: { farmId: string; operationId?: string }) =>
      request<{
        farmId: string
        operationId: string | null
        weather: { provider: string; fetchedAt: string; weatherRiskLevel: string; tempC?: number; precipitationMm?: number; windGustKmh?: number }
        hydric: { provider: string; fetchedAt: string; floodRisk: string; weatherRiskLevel: string; riverDischarge?: number }
      }>('/api/context/weather', { method: 'POST', body }),
    /** GET /api/context/weather?farmId= — últimos snapshots. */
    weather: (farmId: string) =>
      request<{ farmId: string; weather: { tempC: number | null; precipitationMm: number | null; windGustKmh: number | null; riskLevel: string; fetchedAt: string } | null; hydric: { riverDischarge: number | null; floodRisk: string; riskLevel: string; fetchedAt: string } | null }>(`/api/context/weather?farmId=${encodeURIComponent(farmId)}`),
    /** GET /api/context/forecast?farmId= — previsão pública de até 15 dias (Open-Meteo), não persistida. */
    forecast: (farmId: string) =>
      request<{
        farmId: string
        forecast: {
          provider: string
          fetchedAt: string
          days: Array<{ date: string; tempMaxC?: number; tempMinC?: number; precipitationSumMm?: number; windGustMaxKmh?: number; weatherRiskLevel: string }>
        }
      }>(`/api/context/forecast?farmId=${encodeURIComponent(farmId)}`),
    /** GET /api/context/planting-window?farmId= — próxima janela de plantio indicada (ZARC/MAPA). */
    plantingWindow: (farmId: string) =>
      request<{
        farmId: string
        window: {
          cropName: string
          riskLevel: number
          windowLabel: string
          portaria: string
          isCurrentlyInWindow: boolean
          startsInDays: number
          windowStart: string
          windowEnd: string
          windowStartDec: number
          windowEndDec: number
          source: string
          sourceUrl: string
          safra: string
        } | null
      }>(`/api/context/planting-window?farmId=${encodeURIComponent(farmId)}`),
  },

  /** Geofence da fazenda (S7) — Oracle-first. */
  geofence: {
    /** GET /api/farms/:id/geofence — cerca vigente + versões. */
    get: (farmId: string) => request<{ farmId: string; active: { id: string; version: number; polygon: unknown; origin: string } | null; versions: Array<{ id: string; version: number; origin: string; active: boolean; validFrom: string }> }>(`/api/farms/${farmId}/geofence`),
    /** POST /api/farms/:id/geofence — salva nova versão da cerca. */
    save: (farmId: string, body: { polygon: Array<{ lat: number; lng: number }>; origin?: 'MANUAL' | 'IMPORTED' }) =>
      request<{ id: string; farmId: string; points: number; origin: string }>(`/api/farms/${farmId}/geofence`, { method: 'POST', body }),
    /** POST /api/farms/location-evaluations — avalia um ponto contra a cerca. */
    evaluate: (body: { farmId: string; equipmentId?: string; lat: number; lng: number; gpsAccuracyM?: number }) =>
      request<{ farmId: string; insideFence: boolean | null; geofenceVersion: number | null; evaluatedAt: string; alertCreated: boolean }>('/api/farms/location-evaluations', { method: 'POST', body }),
  },

  /** Inbox operacional de alertas (S5) — Oracle-first. */
  alerts: {
    /** GET /api/alerts — lista escopada. */
    list: (params: AlertListParams = {}) =>
      request<Page<OperationalAlert>>('/api/alerts', { query: { ...params } }),
    /** POST /api/alerts/:id/acknowledge — OPEN → ACKNOWLEDGED. */
    acknowledge: (id: string) => request<OperationalAlert>(`/api/alerts/${id}/acknowledge`, { method: 'POST' }),
    /** POST /api/alerts/:id/resolve — → RESOLVED. */
    resolve: (id: string) => request<OperationalAlert>(`/api/alerts/${id}/resolve`, { method: 'POST' }),
    /** GET /api/operations/:id/alerts — polling escopado da operação. */
    byOperation: (operationId: string, params: PaginationParams = {}) =>
      request<Page<OperationalAlert>>(`/api/operations/${operationId}/alerts`, { query: { ...params } }),
  },

  /** Console técnico (DATA_ADMIN_DEMO) — api-contract §10.5. */
  admin: {
    /** GET /api/admin/overview — stats + health de workers/fila. */
    overview: () => request<AdminOverview>('/api/admin/overview'),
    /** GET /api/admin/logs — audit_log filtrado e paginado. */
    logs: (params: AdminLogsParams = {}) =>
      request<Page<AdminLogEntry>>('/api/admin/logs', { query: { ...params } }),
    /** POST /api/admin/evidence/:id/reprocess — re-enfileira evidência FAILED. */
    reprocessEvidence: (id: string) =>
      request<ReprocessResponse>(`/api/admin/evidence/${id}/reprocess`, { method: 'POST' }),
    /** POST /api/admin/orgs — bootstrap de org + membership OWNER. */
    createOrg: (body: AdminCreateOrgRequest) =>
      request<AdminCreateOrgResponse>('/api/admin/orgs', { method: 'POST', body }),
    /** GET /api/admin/orgs — lista paginada de orgs com contagens (S16). */
    listOrgs: (params: AdminOrgListParams = {}) =>
      request<Page<AdminOrgListItem>>('/api/admin/orgs', { query: { ...params } }),
    /** GET /api/admin/orgs/:id — detalhe: membros + farms (S16). */
    getOrg: (id: string) => request<AdminOrgDetail>(`/api/admin/orgs/${id}`),
    /** POST /api/admin/orgs/:id/members — atribui usuário existente à org (S16). */
    addOrgMember: (orgId: string, body: AdminAddOrgMemberRequest) =>
      request<AdminAddOrgMemberResponse>(`/api/admin/orgs/${orgId}/members`, { method: 'POST', body }),
    /** PATCH /api/admin/orgs/:id/members/:membershipId — role/status do membro (S16). */
    updateOrgMember: (orgId: string, membershipId: string, body: AdminUpdateOrgMemberRequest) =>
      request<AdminUpdateOrgMemberResponse>(`/api/admin/orgs/${orgId}/members/${membershipId}`, {
        method: 'PATCH',
        body,
      }),
    /** GET /api/admin/users — busca usuários espelhados para o picker (S16). */
    listUsers: (params: AdminUsersParams = {}) =>
      request<Page<AdminUserItem>>('/api/admin/users', { query: { ...params } }),
    /** GET /api/admin/seals — lista selos com equipamento para o console revogar (Fase 2). */
    listSeals: (params: AdminSealsParams = {}) =>
      request<Page<AdminSealListItem>>('/api/admin/seals', { query: { ...params } }),
    /** GET /api/admin/role-requests — fila de pedidos de papel (ADR-0006). */
    listRoleRequests: (params: AdminRoleRequestListParams = {}) =>
      request<Page<AdminRoleRequestItem>>('/api/admin/role-requests', { query: { ...params } }),
    /** POST /api/admin/role-requests/:id/decide — aprovação escreve o claim no Clerk (server-side). */
    decideRoleRequest: (id: string, body: AdminRoleRequestDecisionRequest) =>
      request<AdminRoleRequestDecisionResponse>(`/api/admin/role-requests/${id}/decide`, { method: 'POST', body }),
    /** POST /api/admin/reset — SOMENTE NODE_ENV !== 'production' (204). */
    reset: () => request<void>('/api/admin/reset', { method: 'POST' }),
  },

  /** Analytics (P0) — calendário por período. Eventos crus; frontend nunca agrega. */
  analytics: {
    /**
     * GET /api/analytics/calendar — Page<CalendarEvent> filtrada por período
     * (`from`/`to`, base `occurredAt` C4) com filtros opcionais `farmId`/`equipmentId`.
     */
    calendar: (params: CalendarPeriodParams) =>
      request<Page<CalendarEvent>>('/api/analytics/calendar', { query: { ...params } }),
    /** GET /api/analytics/summary — totais + média de score_snapshots (nunca recalculado). */
    summary: (params: AnalyticsSummaryParams = {}) =>
      request<AnalyticsSummary>('/api/analytics/summary', { query: { ...params } }),
    /** GET /api/analytics/fleet/evolution — média mensal de risco e outliers da frota. */
    fleetEvolution: (params: AnalyticsSummaryParams = {}) =>
      request<FleetEvolution>('/api/analytics/fleet/evolution', { query: { ...params } }),
    /** GET /api/analytics/equipment/:id/evolution — série temporal do perfil do ativo. */
    evolution: (id: string) =>
      request<EquipmentEvolution>(`/api/analytics/equipment/${encodeURIComponent(id)}/evolution`),
    /** GET /api/analytics/seals-expiring?days=N — selos ACTIVE prestes a expirar. */
    sealsExpiring: (params: SealsExpiringParams = {}) =>
      request<ExpiringSeal[]>('/api/analytics/seals-expiring', { query: { ...params } }),
    /**
     * GET /api/analytics/portfolio — agregação por farm + distribuição por
     * classificação do analista (P0.5). Escopado pelo backend (portfolio_org_id).
     * O frontend NUNCA agrega nem recalculada — recebe o portfólio pronto.
     */
    portfolio: (params: AnalystPortfolioParams = {}) =>
      request<AnalystPortfolio>('/api/analytics/portfolio', { query: { ...params } }),
    /** GET /api/analytics/portfolio/overview — read model macro da carteira ativa. */
    portfolioOverview: (params: AnalystPortfolioOverviewParams = {}) =>
      request<AnalystPortfolioOverview>('/api/analytics/portfolio/overview', { query: { ...params } }),
  },

  /** Rotas públicas (sem auth) — api-contract §10.6. */
  public: {
    /** GET /api/public/dossiers/:token — Dossiê de Saúde LGPD-filtrado. 404 genérico. */
    dossier: (token: string) =>
      request<DossierPublic>(`/api/public/dossiers/${encodeURIComponent(token)}`, { auth: false }),
    /** GET /api/public-key — JWKS Ed25519 (não-repúdio do selo). */
    publicKey: () => request<PublicKeyResponse>('/api/public-key', { auth: false }),
  },
}

export type ApiClient = typeof apiClient
