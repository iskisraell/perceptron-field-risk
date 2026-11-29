/**
 * Contratos canônicos do motor — espelho de `docs/design/contracts-canonicos.md` (§1–§6).
 *
 * Fonte única de verdade (F1). Convenções:
 * - Contratos do Gemini (formato B de vistoria e de perfil) em **snake_case**,
 *   persistidos em `gemini_analyses.raw_response` / `equipment_profiles.verdict_json`.
 * - DTOs REST em **camelCase** (convenção do `openapi.yaml`).
 * - Enums em ASCII no banco (`BAIXO`, `MODERADO`, ...); o rótulo acentuado é responsabilidade da UI.
 *
 * Em divergência entre docs de design, `contracts-canonicos.md` VENCE.
 */

// ---------------------------------------------------------------------------
// §1.2 / §2.2 — Enums do domínio (C9, C1)
// ---------------------------------------------------------------------------

/** Classificação canônica do score — usada na vistoria e no perfil. */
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
 * Consome o enum `InspectionStatus` deste contrato; a UI formata a partir daqui e
 * NUNCA computa risco (o guardião decide). Espelhado em `src/lib/api.ts`.
 */
export const INSPECTION_STATUS_META: Record<InspectionStatus, { label: string; tone: StatusTone }> = {
  DRAFT: { label: 'Rascunho', tone: 'neutral' },
  SUBMITTED: { label: 'Enviada — aguardando análise', tone: 'neutral' },
  PROCESSING: { label: 'Em análise', tone: 'neutral' },
  PENDING_REVIEW: { label: 'Aguardando revisão de especialista', tone: 'warn' },
  APPROVED_SEAL: { label: 'Aprovada — Selo emitido', tone: 'ok' },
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

/** Motivo do selo no dossiê público — enum estruturado (C13), nunca comentário livre do revisor. */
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

/** Papel do usuário — espelho do claim Clerk (`users.role`). ADR-0005: FIELD_OPERATOR é o papel do operador de campo. */
export type Role = 'RURAL_USER' | 'SOMPO_REVIEWER' | 'DATA_ADMIN_DEMO' | 'FIELD_OPERATOR'

/** Ciclo de uma solicitação de papel (`FR_ROLE_REQUESTS.STATUS`) — ADR-0006. */
export type RoleRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

/** Papéis elegíveis a pedido no onboarding (RURAL_USER é autosserviço, nunca solicitado). */
export type RequestableRole = 'FIELD_OPERATOR' | 'SOMPO_REVIEWER' | 'DATA_ADMIN_DEMO'

/** Escopo de acesso Sompo (`sompo_access_assignments.scope_type`). */
export type ScopeType = 'FARM' | 'PORTFOLIO' | 'EQUIPMENT'

/** Tipo de organização — `FR_ORGANIZATIONS.TYPE`. */
export type OrganizationType = 'SOMPO' | 'FARM' | 'COOPERATIVA'

/** Status de organização — `FR_ORGANIZATIONS.STATUS`. */
export type OrganizationStatus = 'ACTIVE' | 'SUSPENDED'

/** Papel dentro de uma organização — `FR_ORG_MEMBERSHIPS.ROLE`. */
export type MembershipRole = 'OWNER' | 'ADMIN' | 'REVIEWER' | 'MEMBER' | 'VIEWER'

/** Status de membership — `FR_ORG_MEMBERSHIPS.STATUS`. */
export type MembershipStatus = 'INVITED' | 'ACTIVE' | 'REMOVED'

// ---------------------------------------------------------------------------
// §2.3 — Operação de campo (ADR-0005 / roadmap operação-alertas)
// Contrato mínimo das entidades novas; o DDL Oracle chega nas slices S3–S5.
// ---------------------------------------------------------------------------

/** Ciclo da operação — contêiner temporal do uso do equipamento (NUNCA o status da vistoria). */
export type OperationStatus = 'START_PENDING' | 'ACTIVE' | 'PAUSED' | 'FINISHED' | 'CANCELLED'

/** Ledger append-only de eventos da operação (`FR_OPERATION_EVENTS`). */
export type OperationEventType = 'STARTED' | 'PAUSED' | 'RESUMED' | 'FINISHED' | 'CANCELLED'

/** Fonte de uma leitura de horímetro (`FR_METER_READINGS`). `DERIVED_SESSION_TIME` nunca é rotulado como medido. */
export type MeterReadingSource =
  | 'APP_CAPTURED'
  | 'TELEMETRY_REAL_ANONYMIZED_EXTERNAL'
  | 'SYNTHETIC_REPLAY'
  | 'DERIVED_SESSION_TIME'

/** Como o produto manifesta horas de uso — o contador prefere medido, depois estimado, senão indisponível. */
export type HourUsageKind = 'MEASURED' | 'ESTIMATED' | 'UNAVAILABLE'

/** Status do vínculo app ↔ telemetria (`FR_EQUIPMENT_CROSSWALK`). Só `CONFIRMED` na vigência gera alerta do ativo. */
export type MappingStatus = 'CONFIRMED' | 'PENDING' | 'CONFLICTING' | 'EXPIRED'

/** Origem temporal do dado — replay é controlado pelo servidor; o frontend nunca fabrica chegada em tempo real. */
export type ReplayKind = 'LIVE' | 'REPLAY'

// ---------------------------------------------------------------------------
// §2.3 — DTOs REST do domínio de operação de campo (ADR-0005 / S3–S4)
// Espelham as tabelas FR_OPERATIONS / FR_OPERATION_EVENTS / FR_METER_READINGS.
// ---------------------------------------------------------------------------

/** Evento do ledger append-only de uma operação (`FR_OPERATION_EVENTS`). */
export interface OperationEvent {
  id: number
  operationId: string
  eventType: OperationEventType
  occurredAt: string
  requestId?: string | null
}

/** Operação de campo (`FR_OPERATIONS`) — contêiner temporal do uso do equipamento. */
export interface Operation {
  id: string
  organizationId: string
  farmId: string
  farmName?: string
  equipmentId: string
  equipment?: { id: string; make: string; model: string; serialNumber: string }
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
  /** Preenchido no GET detalhe. */
  events?: OperationEvent[]
  latestMeterReading?: { valueHours: number; capturedAt: string } | null
}

/** Leitura de horímetro (`FR_METER_READINGS`). */
/** Severidade de um alerta operacional. */
export type AlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

/** Origem do alerta — mantém a fonte distinta (S5). */
export type AlertType = 'TELEMETRY' | 'CLIMATE' | 'HYDRIC' | 'GEOFENCE' | 'SYSTEM'

/** Ciclo do alerta na inbox operacional. */
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'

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

/** POST /api/operations. */
export interface CreateOperationRequest {
  farmId: string
  equipmentId: string
  /** Vistoria de abertura concluída que deu origem ao turno. */
  openingInspectionId?: string
  clientRequestId?: string
}

/** POST /api/meter-readings. */
export interface CreateMeterReadingRequest {
  equipmentId: string
  valueHours: number
  capturedAt: string
  source?: MeterReadingSource
  operationId?: string
  quality?: string
  isEstimated?: boolean
}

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
  // S5a: contradição entre a resposta binária do checklist e o veredito por eixo da visão.
  // Fato do backend, nunca recomputo de score (ADR-0001/0002).
  | 'CHECKLIST_VISION_DIVERGENT'
  // Aposentado como gate de revisão na v1 (C7); mantido apenas como fato registrado para auditoria.
  | 'LOW_EVIDENCE_CONFIDENCE'

// ---------------------------------------------------------------------------
// §1.1 — Formato B: contrato do score de vistoria (evento, estágio 1)
// Persistido em `gemini_analyses.raw_response` (snake_case).
// ---------------------------------------------------------------------------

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
 * O backend é guardião de fatos: nunca compõe pesos nem decide score.
 */
export interface FormatB {
  riskScore: number
  classification: Classification
  axis: FormatBAxis
  /** Divergências checklist × visão — não-vazio ⇒ revisão humana obrigatória (fato binário). */
  divergence: string[]
  evidence_flags: EvidenceFlag[]
  /** Confiança auto-avaliada (0–1); nunca entra no `riskScore` (C7). */
  ai_confidence: number
  /** Proposta do modelo — o backend pode forçar `true` por fato binário (C7). */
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

// ---------------------------------------------------------------------------
// §2.1 — Contrato do perfil do equipamento (ativo, estágio 2)
// Persistido em `equipment_profiles.verdict_json` (snake_case).
// ---------------------------------------------------------------------------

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

/** Veredito do ativo (formato B análogo) — `asset_score` é canônico; `profile_score`/`riskScore` NÃO existem aqui (C1). */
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

// ---------------------------------------------------------------------------
// §3 / §4 — Suporte ao schema (sidecar/contexto normalizado)
// ---------------------------------------------------------------------------

/** `inspections.sidecar_json` — metadados DECLARADOS no device (EXIF bruto morre no device, LGPD). */
export interface SidecarJson {
  appId: string
  userId: string
  deviceId: string
  gps: { lat: number; lng: number; accuracyM: number }
  timestamp: string
  serial: string
  [key: string]: unknown
}

/** `inspections.context_json` — contexto normalizado para o Gemini (resumo de clima/telemetria). */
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

// ---------------------------------------------------------------------------
// §6 — DTOs REST (camelCase, convenção do `openapi.yaml`)
// ---------------------------------------------------------------------------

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
 * POST /api/inspections — recebe SOMENTE evidência bruta. Campos de julgamento de IA
 * (ver `AIJudgmentField`) são rejeitados com 400 — o score de vistoria é decidido pelo Gemini no servidor.
 * `occurredAt` é o timestamp local do device ao concluir o wizard (C4) — base do `valid_until` do Selo.
 */
export interface CreateInspectionRequest {
  clientRequestId: string
  equipmentId: string
  farmId: string
  operationMode: OperationMode
  occurredAt: string
  gps: GpsPoint
  checklist: ChecklistItemInput[]
  /** 3 slots já confirmados (`DONE`): FRONT_VIEW, LATERAL_VIEW, SERIAL_PLATE. */
  evidenceAssetIds: string[]
  /** S3/S4: vistoria de abertura — cria a operação de turno vinculada (Oracle-only). */
  isOpening?: boolean
}

/** Campos de julgamento de IA proibidos no `POST /api/inspections` — em snake_case OU camelCase (C9). */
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

/** Análise Gemini (formato B) exposta na API — campos `required` em snake_case (C9). */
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
  /** Perfil do ativo já gerado (`equipment.current_profile_id != null`) — NUNCA inferido por 404. */
  hasProfile: boolean
  /** Quantidade de vistorias capturadas pelo usuário atual neste equipamento. */
  myInspectionCount: number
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

/**
 * Perfil do equipamento (API, ADR-0002) — veredito do ativo consolidado pelo Gemini (C1).
 * `assetScore` NUNCA é `riskScore` nem `profile_score`.
 */
export interface EquipmentProfile {
  equipmentId: string
  /** Schema/rubrica do perfil (ex.: 'perfil-v1') — C10 (NÃO rubric_version). Coluna `equipment_profiles.profile_version`. */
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
  compliance?: ProfileCompliance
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
    status: SealStatus
    validUntil?: string
    /** S2b: estado de vencimento próximo. Sinal de estado do certificado — nunca score. */
    expiryWarning?: 'EXPIRING_30D' | 'EXPIRING_60D'
  } | null
  generatedAt: string
}

export interface Farm {
  id: string
  name: string
  city: string
  uf: string
  region?: string
  cep?: string
  lat?: number
  lng?: number
  active?: boolean
}

export interface CreateFarmRequest {
  name: string
  city: string
  uf: string
  region?: string
  cep?: string
  lat?: number
  lng?: number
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
  criticalFailuresCount?: number
  aiConfidence?: number
  submittedAt?: string
}

/** Paginação padrão de listagens. */
export interface Page<T> {
  data: T[]
  page: number
  pageSize: number
  total: number
  hasMore: boolean
}

/**
 * Dossiê de Saúde público (LGPD-filtrado, C13). Expõe SOMENTE campos não quase-identificantes:
 * `make`, `model`, `fabrication_year`, `total_operating_hours`, `asset_classification`, `trend`,
 * `seal {status, valid_until, reason}` e, por vistoria, indicadores operacionais (`classification`
 * e `riskScore` — D3, score-over-time). NÃO expõe serial (nem mascarado), cidade/região, GPS,
 * nome de operador, comentário de revisor ou fotos com identificação. `seal.reason` é enum
 * estruturado (`SealReason`).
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
  disclaimer: string
}

// ---------------------------------------------------------------------------
// §7 — Calendário de análises (P0 analytics): período → eventos com score de vistoria
// ---------------------------------------------------------------------------

/**
 * Query do calendário de análises (P0). `from`/`to` delimitam o período; a base de
 * data é `occurredAt` (C4). O servidor NÃO agrega nada no cliente — devolve eventos
 * crus; qualquer agregação (média, distribuição, cobertura) é backend (P1).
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
 * Evento do calendário de análises (P0) — 1 por vistoria com score_snapshot.
 * `riskScore` é o score de VISTORIA (evento, do score_snapshots); `assetScore` do
 * perfil NÃO vive aqui (C1) — separação explícita risco do evento vs risco do ativo.
 * `status` usa `InspectionStatus` e a UI formata via `INSPECTION_STATUS_META`.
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

// ---------------------------------------------------------------------------
// §8 — Analytics (P0.3): resumo, evolução do ativo, vencimentos de selo, portfólio
// ---------------------------------------------------------------------------

/** Resumo de analytics por período — totais e média vindo de `score_snapshots` (NUNCA recalculado). */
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

/** Série mensal do risco operacional médio da frota, já agregada e escopada pelo backend. */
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
  /** Maiores desvios absolutos da média naquele mês, para leitura dos outliers. */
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

/** Item agregado do portfólio do analista por farm/equipamento. */
export interface PortfolioFarmAgg {
  farmId: string
  farmName: string
  equipmentCount: number
  inspectionCount: number
  avgRiskScore: number | null
}

/** Distribuição por classificação no portfólio. */
export interface PortfolioClassificationDist {
  classification: Classification
  count: number
}

/** Leitura por ativo para priorizaÃ§Ã£o do reviewer (P0.6). */
export interface PortfolioEquipmentSignal {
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
  /** Última vistoria dentro do recorte filtrado, não necessariamente a última histórica. */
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

/** Portfólio do analista — agregações escopadas pela org da atribuição. */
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
  byFarm: PortfolioFarmAgg[]
  distribution: PortfolioClassificationDist[]
  byEquipment: PortfolioEquipmentSignal[]
}

/** Linha de saúde atual do portfólio, baseada no perfil vigente do ativo. */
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

/** Ativo que explica uma prioridade do recorte analítico. */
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

/** Visão macro do portfólio ativo do analista, pronta para consumo da UI. */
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
  profileDistribution: Array<PortfolioClassificationDist & { averageScore: number | null }>
  byFarm: AnalystPortfolioOverviewFarm[]
  attention: AnalystPortfolioOverviewAttention[]
}
