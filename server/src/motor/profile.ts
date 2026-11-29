/**
 * profile.ts — lógica de janela N do perfil do equipamento (estágio 2 do motor).
 *
 * Fronteira (ADR-0002): o backend NÃO decide o score do ativo nem a elegibilidade — ele
 * FORNECE os fatos (janela resolvida, fatores estruturados das vistorias — C11) e o Gemini
 * consolida o veredito. Este módulo resolve a JANELA (política N/dias), monta o payload de
 * entrada do perfil (`gemini-perfil-v1.md §3`) e deriva `recompute_key` (idempotência — C2).
 *
 * Regras do gate F1 (contracts-canonicos §7): WINDOW_N=5, WINDOW_DAYS=365,
 * MIN_FOR_TREND=2, MIN_FOR_ELIGIBILITY=2 — config-driven (`MOTOR_CONFIG.window`).
 */

import { configHash, MOTOR_CONFIG, sha256Hex, MOTOR_VERSIONS } from './config'
import type { MotorConfig } from './config'
import type { PerfilPromptInspection, PerfilPromptHistoryFact, PerfilPromptPayload } from './prompts'
import type { Classification, EvidenceFlag, FormatBAxis, InspectionStatus, OperationMode, ProfileWindow, WeatherRiskLevel } from '../types/contracts'

// ---------------------------------------------------------------------------
// Tipos de entrada (fatos que a camada de dados fornece)
// ---------------------------------------------------------------------------

export type RecomputeReason = 'SNAPSHOT_CLOSED' | 'MANUAL_READ' | 'DAILY_JOB'

export interface ProfileEquipmentInput {
  id: string
  make: string
  model: string
  fabricationYear: number | null
  totalOperatingHours: number | null
  operationModeDefault: OperationMode
}

export interface ProfileChecklistSummary {
  passedCodes: string[]
  failedCodes: string[]
  criticalFailuresCount: number
}

/** Uma vistoria FECHADA com snapshot válido (insumo do perfil — vereditos imutáveis). */
export interface ProfileInspectionInput {
  inspectionId: string
  occurredAt: string // ISO 8601
  status: InspectionStatus
  rubricVersion: string | null // semver da rubrica do estágio 1 (C10)
  promptVersion: string | null // slug do prompt do estágio 1 (C10)
  riskScore: number
  classification: Classification
  axis: FormatBAxis
  divergence: string[]
  evidenceFlags: EvidenceFlag[]
  aiConfidence: number
  needsHumanReview: boolean
  checklistSummary: ProfileChecklistSummary | null
  weatherRiskLevel: WeatherRiskLevel | null
}

export interface ProfileHistoryFactInput {
  code: string
  occurredAt: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  detail: string
}

export interface LatestPendingReviewInput {
  inspectionId: string
  occurredAt: string
}

export interface ProfileWindowInput {
  equipment: ProfileEquipmentInput
  /** Vistorias TERMINAIS com snapshot válido (APPROVED_SEAL|REJECTED|RE_INSPECTION_REQUESTED|SUPERSEDED). */
  inspections: ProfileInspectionInput[]
  /** Vistoria mais recente em PENDING_REVIEW (não entra na janela; apenas reportada). */
  latestPendingReview: LatestPendingReviewInput | null
  historyFacts?: ProfileHistoryFactInput[]
  reason: RecomputeReason
  config?: MotorConfig
}

export interface ProfileWindowResult {
  /** false = sem vistorias fechadas na janela → perfil inexistente (spec §2.3). */
  canCompute: boolean
  notComputableReason?: string
  /** Vistorias da janela, ordenadas por occurred_at ASC (payload do perfil). */
  included: ProfileInspectionInput[]
  window: ProfileWindow
  awaitingReview: boolean
  recomputeKey: string
  payload: PerfilPromptPayload | null
}

// ---------------------------------------------------------------------------
// Regras do perfil (config-driven — gate F1 §7)
// ---------------------------------------------------------------------------

/** Tendência exige ≥ MIN_FOR_TREND pontos comparáveis. */
export function canComputeTrend(includedCount: number, config: MotorConfig = MOTOR_CONFIG): boolean {
  return includedCount >= config.window.minForTrend
}

/** Elegibilidade plena (1º Selo) exige ≥ MIN_FOR_ELIGIBILITY vistorias. */
export function canBeEligible(includedCount: number, config: MotorConfig = MOTOR_CONFIG): boolean {
  return includedCount >= config.window.minForEligibility
}

/** recompute_key = sha256(inspection_ids da janela + reason) → idempotência (C2). */
export function computeRecomputeKey(inspectionIds: string[], reason: RecomputeReason): string {
  const canonical = [...inspectionIds].sort().join(',') + '|' + reason
  return sha256Hex(canonical)
}

// ---------------------------------------------------------------------------
// Janela N
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000

function toEpoch(iso: string): number {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? 0 : t
}

/**
 * Resolve a janela do perfil a partir das vistorias fechadas:
 * 1) ordena por occurred_at desc; 2) corta no horizonte WINDOW_DAYS (referência = a mais
 *    recente); 3) pega as WINDOW_N mais recentes; 4) devolve em ordem ASC (payload §3).
 */
export function buildProfileWindow(input: ProfileWindowInput): ProfileWindowResult {
  const config = input.config ?? MOTOR_CONFIG
  const { n, days, minForTrend, minForEligibility } = config.window

  const awaitingReview = input.latestPendingReview != null
  const pendingReviewCount = awaitingReview ? 1 : 0

  const sortedDesc = [...input.inspections].sort((a, b) => toEpoch(b.occurredAt) - toEpoch(a.occurredAt))

  const maxAt = sortedDesc.length > 0 ? sortedDesc[0].occurredAt : null
  const horizonEpoch = maxAt != null ? toEpoch(maxAt) - days * DAY_MS : null

  const withinHorizon = horizonEpoch != null ? sortedDesc.filter((i) => toEpoch(i.occurredAt) >= horizonEpoch) : sortedDesc
  const topN = withinHorizon.slice(0, n)
  const included = [...topN].sort((a, b) => toEpoch(a.occurredAt) - toEpoch(b.occurredAt))

  if (included.length === 0) {
    return {
      canCompute: false,
      notComputableReason:
        'sem vistorias fechadas com snapshot válido no horizonte da janela (perfil inexistente — equipment.status=NEEDS_INITIAL_INSPECTION)',
      included: [],
      window: { included_count: 0, min_at: '', max_at: '', pending_review_count: pendingReviewCount },
      awaitingReview,
      recomputeKey: computeRecomputeKey([], input.reason),
      payload: null,
    }
  }

  const window: ProfileWindow = {
    included_count: included.length,
    min_at: included[0].occurredAt,
    max_at: included[included.length - 1].occurredAt,
    pending_review_count: pendingReviewCount,
  }

  const recomputeKey = computeRecomputeKey(
    included.map((i) => i.inspectionId),
    input.reason,
  )

  const payload = buildProfilePayload(input, included, window, config)

  return { canCompute: true, included, window, awaitingReview, recomputeKey, payload }
}

// ---------------------------------------------------------------------------
// Payload de entrada do perfil (gemini-perfil-v1.md §3)
// ---------------------------------------------------------------------------

function toPerfilPromptInspection(i: ProfileInspectionInput): PerfilPromptInspection {
  return {
    inspection_id: i.inspectionId,
    occurred_at: i.occurredAt,
    status: i.status,
    rubric_version: i.rubricVersion,
    prompt_version: i.promptVersion,
    risk_score: i.riskScore,
    classification: i.classification,
    axis: {
      physical_condition: {
        verdict: i.axis.physical_condition.verdict,
        factors: i.axis.physical_condition.factors,
        observations: i.axis.physical_condition.observations,
      },
      operational_compliance: {
        verdict: i.axis.operational_compliance.verdict,
        factors: i.axis.operational_compliance.factors,
        observations: i.axis.operational_compliance.observations,
      },
      context: {
        verdict: i.axis.context.verdict,
        factors: i.axis.context.factors,
        observations: i.axis.context.observations,
      },
    },
    divergence: i.divergence,
    evidence_flags: i.evidenceFlags,
    ai_confidence: i.aiConfidence,
    needs_human_review: i.needsHumanReview,
    checklist_summary: i.checklistSummary
      ? {
          passed_codes: i.checklistSummary.passedCodes,
          failed_codes: i.checklistSummary.failedCodes,
          critical_failures_count: i.checklistSummary.criticalFailuresCount,
        }
      : null,
    weather_risk_level: i.weatherRiskLevel,
  }
}

function toHistoryFact(f: ProfileHistoryFactInput): PerfilPromptHistoryFact {
  return { code: f.code, occurred_at: f.occurredAt, severity: f.severity, detail: f.detail }
}

/** Monta o payload de fatos que o backend fornece ao Gemini (janela já resolvida). */
export function buildProfilePayload(
  input: ProfileWindowInput,
  included: ProfileInspectionInput[],
  window: ProfileWindow,
  config: MotorConfig = MOTOR_CONFIG,
): PerfilPromptPayload {
  return {
    profile_version: MOTOR_VERSIONS.profileVersion,
    config_hash: configHash(config),
    equipment: {
      id: input.equipment.id,
      make: input.equipment.make,
      model: input.equipment.model,
      fabrication_year: input.equipment.fabricationYear,
      total_operating_hours: input.equipment.totalOperatingHours,
      operation_mode_default: input.equipment.operationModeDefault,
    },
    window_policy: {
      n_max: config.window.n,
      days_max: config.window.days,
      min_for_trend: config.window.minForTrend,
      min_for_eligibility: config.window.minForEligibility,
      included_count: window.included_count,
      min_at: window.min_at,
      max_at: window.max_at,
    },
    inspections: included.map(toPerfilPromptInspection),
    latest_pending_review: input.latestPendingReview
      ? {
          inspection_id: input.latestPendingReview.inspectionId,
          occurred_at: input.latestPendingReview.occurredAt,
          status: 'PENDING_REVIEW',
        }
      : null,
    history_facts: (input.historyFacts ?? []).map(toHistoryFact),
  }
}
