/**
 * build.ts — construtores determinísticos da fixture demo.
 *
 * Converte as definições em JSON (farms/equipment/inspections) nos valores que o
 * pipeline de verdade persistiria: eixo do formato B, snapshot, perfil do equipamento
 * e selo. Espelha as regras do motor (guardian.ts / mockPerfilResult) para os dados
 * da fixture baterem com o comportamento em execução (ADR-0001/0002).
 */

import { classifyScore, configHash, MOTOR_VERSIONS } from '../../../src/motor/config'
import { checklistItemsCatalogSeed } from '../../../src/lib/checklist-catalog'
import { sha256Hex } from './ids'
import type {
  Classification,
  EquipmentProfileVerdict,
  EvidenceFlag,
  FormatB,
  FormatBAxis,
  GuardianVerdict,
  HistoryFlag,
  OperationMode,
  ProfileWindow,
  Trend,
} from '../../../src/types/contracts'

// ---------------------------------------------------------------------------
// Catálogo de checklist (C6) — derivado do seed canônico (nunca duplicado aqui)
// ---------------------------------------------------------------------------

export const CRITICAL_ITEM_CODES = new Set<string>(
  checklistItemsCatalogSeed.filter((c) => c.isCriticalFailure).map((c) => c.itemCode),
)

export const CHECKLIST_ITEM_CODES = checklistItemsCatalogSeed.map((c) => c.itemCode)

function allPassed(): Record<string, boolean> {
  return Object.fromEntries(CHECKLIST_ITEM_CODES.map((code) => [code, true]))
}

/** Padrões de checklist da fixture (item declarado → Eixo B OPERATIONAL_COMPLIANCE). */
export const CHECKLIST_PATTERNS: Record<string, Record<string, boolean>> = {
  ALL_OK: allPassed(),
  MAINTENANCE_FAILED: { ...allPassed(), MAINTENANCE_UP_TO_DATE: false },
  LEAK_FAILED: { ...allPassed(), NO_VISIBLE_LEAK: false },
  LASHING_FAILED: { ...allPassed(), SECURE_LASHING: false },
  DOCS_PPE_FAILED: { ...allPassed(), DOCS_OK: false, PPE_PRESENT: false },
  STORAGE_FAILED: { ...allPassed(), PROPER_STORAGE: false, CLEAR_AREA: false },
  MULTI_FAIL: { ...allPassed(), MAINTENANCE_UP_TO_DATE: false, NO_VISIBLE_LEAK: false },
}

export function buildChecklist(pattern: string): Array<{ itemCode: string; passed: boolean }> {
  const flags = CHECKLIST_PATTERNS[pattern] ?? CHECKLIST_PATTERNS.ALL_OK
  return CHECKLIST_ITEM_CODES.map((itemCode) => ({ itemCode, passed: flags[itemCode] ?? true }))
}

export function countCriticalFailures(items: Array<{ itemCode: string; passed: boolean }>): number {
  return items.reduce((acc, it) => acc + (it.passed ? 0 : CRITICAL_ITEM_CODES.has(it.itemCode) ? 1 : 0), 0)
}

// ---------------------------------------------------------------------------
// Formato B — eixo do score de vistoria (estágio 1)
// ---------------------------------------------------------------------------

export interface AxisBuildOptions {
  criticalFailuresCount: number
  divergenceCount: number
  lowConfidence: boolean
  transport: boolean
}

const AXIS_FACTORS: Record<string, string[]> = {
  physical_BAIXO: ['sem_anomalia_visivel'],
  physical_MODERADO: ['desgaste_avancado'],
  physical_ALTO: ['vazamento_ativo'],
  physical_CRITICO: ['dano_estrutural_critico', 'corrosao_estrutural'],
  operational_BAIXO: ['checklist_integra'],
  operational_MODERADO: ['manutencao_atrasada'],
  operational_ALTO: ['falha_critica_declarada'],
  operational_CRITICO: ['falha_critica_declarada', 'operacao_insegura'],
  context_NORMAL: ['clima_normal', 'modo_campo'],
  context_ATENCAO: ['clima_atencao', 'modo_transporte'],
  context_CRITICO: ['clima_critico'],
}

/**
 * Constrói um eixo plausível e CONSISTENTE com as invariantes do guardião
 * (rubric-vistoria §4.2): A/B CRITICO ⇒ score>=70; C CRITICO ⇒ score>=50; nenhum
 * eixo A/B pior que MODERADO ⇒ score<70.
 */
export function buildAxis(riskScore: number, opts: AxisBuildOptions): FormatBAxis {
  const hasCritical = opts.criticalFailuresCount > 0
  const observations = (code: string): string[] => [`${code.replace(/_/g, ' ')} (observado/declarado)`]

  let physical: Classification
  let operational: Classification
  let context: 'NORMAL' | 'ATENCAO' | 'CRITICO'

  if (riskScore >= 85) {
    physical = hasCritical ? 'MODERADO' : 'CRITICO'
    operational = hasCritical ? 'CRITICO' : 'MODERADO'
    context = opts.divergenceCount > 0 ? 'ATENCAO' : 'NORMAL'
  } else if (riskScore >= 70) {
    physical = hasCritical ? 'MODERADO' : 'ALTO'
    operational = hasCritical ? 'ALTO' : 'MODERADO'
    context = opts.transport ? 'ATENCAO' : 'NORMAL'
  } else if (riskScore >= 50) {
    physical = 'BAIXO'
    operational = hasCritical ? 'ALTO' : 'BAIXO'
    context = opts.divergenceCount > 0 ? 'ATENCAO' : 'NORMAL'
  } else {
    physical = 'BAIXO'
    operational = 'BAIXO'
    context = opts.lowConfidence ? 'ATENCAO' : 'NORMAL'
  }

  return {
    physical_condition: {
      verdict: physical,
      factors: AXIS_FACTORS[`physical_${physical}`],
      observations: observations(`physical_${physical}`),
    },
    operational_compliance: {
      verdict: operational,
      factors: AXIS_FACTORS[`operational_${operational}`],
      observations: observations(`operational_${operational}`),
    },
    context: {
      verdict: context,
      factors: AXIS_FACTORS[`context_${context}`],
      observations: observations(`context_${context}`),
    },
  }
}

export interface ScoreSpec {
  risk: number
  confidence: number
  review: boolean
  divergence: string[]
  flags: EvidenceFlag[]
  recommendation: string
}

/** Monta o formato B completo (espelho do que o Gemini devolveria). */
export function buildFormatB(axis: FormatBAxis, spec: ScoreSpec): FormatB {
  return {
    riskScore: spec.risk,
    classification: classifyScore(spec.risk),
    axis,
    divergence: spec.divergence,
    evidence_flags: spec.flags,
    ai_confidence: spec.confidence,
    needs_human_review: spec.review,
    recommendation: spec.recommendation,
  }
}

// ---------------------------------------------------------------------------
// Guardião de fatos — espelho do guardVistoria (gatilhos binários)
// ---------------------------------------------------------------------------

export interface GuardianMirror {
  needsHumanReview: boolean
  verdicts: GuardianVerdict[]
  criticalFailuresCount: number
}

export interface GuardianMirrorInput {
  risk: number
  confidence: number
  modelReview: boolean
  divergence: string[]
  criticalFailuresCount: number
  serialMismatch: boolean
  gpsDivergent: boolean
}

export function mirrorGuardian(input: GuardianMirrorInput): GuardianMirror {
  const verdicts: GuardianVerdict[] = []
  let needsHumanReview = input.modelReview
  if (input.criticalFailuresCount >= 1) {
    needsHumanReview = true
    verdicts.push('CRITICAL_FAILURE')
  }
  if (input.divergence.length > 0) needsHumanReview = true
  if (input.confidence < 0.6) {
    needsHumanReview = true
    verdicts.push('LOW_EVIDENCE_CONFIDENCE')
  }
  if (input.risk >= 70) needsHumanReview = true
  if (input.serialMismatch) {
    needsHumanReview = true
    verdicts.push('SERIAL_MISMATCH')
  }
  if (input.gpsDivergent) {
    needsHumanReview = true
    verdicts.push('GPS_DIVERGENT')
  }
  return { needsHumanReview, verdicts, criticalFailuresCount: input.criticalFailuresCount }
}

// ---------------------------------------------------------------------------
// Perfil do equipamento — espelho do mockPerfilResult (estágio 2)
// ---------------------------------------------------------------------------

export interface WindowFacts {
  includedCount: number
  minAt: Date
  maxAt: Date
  pendingReviewCount: number
}

export function buildWindow(
  terminal: Array<{ occurredAt: Date }>,
  pendingReviewCount: number,
): { facts: WindowFacts; window: ProfileWindow } {
  const includedCount = terminal.length
  const minAt = includedCount > 0 ? terminal[0].occurredAt : new Date(0)
  const maxAt = includedCount > 0 ? terminal[includedCount - 1].occurredAt : new Date(0)
  return {
    facts: { includedCount, minAt, maxAt, pendingReviewCount },
    window: {
      included_count: includedCount,
      min_at: minAt.toISOString(),
      max_at: maxAt.toISOString(),
      pending_review_count: pendingReviewCount,
    },
  }
}

export interface ProfileHistoryFactInput {
  code: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  blocking: boolean
  detail: string
}

export function buildHistoryFlags(facts: ProfileHistoryFactInput[]): HistoryFlag[] {
  return facts.map((f) => ({
    code: f.code,
    severity: f.severity,
    detail: f.detail,
    blocking: f.blocking,
  }))
}

export interface ProfileDeriveResult {
  assetScore: number
  assetClassification: Classification
  trend: Trend
  eligible: boolean
  awaitingReview: boolean
  consistent: boolean
  verdict: EquipmentProfileVerdict
}

/**
 * Deriva o veredito do perfil como o mock faria: asset_score ancorado no score de
 * vistoria mais recente; tendência vs primeiro ponto; elegibilidade exige janela
 * >= MIN_FOR_ELIGIBILITY, asset<70, sem vistoria aguardando revisão e sem bloqueadores.
 */
export function deriveProfile(
  windowFacts: WindowFacts,
  terminal: Array<{ occurredAt: Date; riskScore: number }>,
  historyFacts: ProfileHistoryFactInput[],
): ProfileDeriveResult {
  const { includedCount, pendingReviewCount } = windowFacts
  const anchor = includedCount > 0 ? terminal[terminal.length - 1].riskScore : 0
  const first = includedCount > 0 ? terminal[0].riskScore : 0
  const assetScore = anchor
  const assetClassification = classifyScore(assetScore)

  const trend: Trend =
    includedCount < 2 ? 'INSUFICIENTE' : anchor < first ? 'MELHORANDO' : anchor > first ? 'PIORANDO' : 'ESTAVEL'

  const blocking = historyFacts.filter((h) => h.blocking)
  const awaitingReview = pendingReviewCount > 0
  const eligible = includedCount >= 2 && assetScore < 70 && !awaitingReview && blocking.length === 0

  const axisTrend: Trend = includedCount < 2 ? 'INSUFICIENTE' : trend
  const consistent = includedCount >= 2 && blocking.length === 0

  const history_flags = buildHistoryFlags(historyFacts)

  const sealReason = blocking.length > 0
    ? `fatos bloqueantes no histórico: ${blocking.map((h) => h.code).join(', ')}`
    : includedCount < 2
      ? `base insuficiente (${includedCount}/2 vistorias mínimas)`
      : assetScore >= 70
        ? `score do ativo elevado (${assetScore})`
        : awaitingReview
          ? 'vistoria mais recente aguardando revisão humana'
          : 'ativo qualificado pela janela analisada'

  const verdict: EquipmentProfileVerdict = {
    asset_score: assetScore,
    asset_classification: assetClassification,
    trend,
    trend_basis: `${includedCount} pontos (${terminal.map((t) => t.occurredAt.toISOString().slice(0, 7)).join(', ')})`,
    axis_summary: {
      physical_condition: { trend: axisTrend, consistent, observations: [] },
      operational_compliance: { trend: includedCount >= 2 ? 'ESTAVEL' : 'INSUFICIENTE', consistent, observations: [] },
      context: { trend: includedCount >= 2 ? 'ESTAVEL' : 'INSUFICIENTE', consistent, observations: [] },
    },
    compliance: {
      consistent,
      consistent_axis: consistent ? ['physical_condition', 'operational_compliance', 'context'] : [],
      inconsistent_axis: consistent ? [] : ['operational_compliance'],
      observations: consistent ? [] : ['divergências entre checklist e evidências na janela analisada'],
    },
    history_flags,
    seal: { eligible, reason: sealReason, blocking_flags: blocking.map((h) => h.code) },
    recommendation: awaitingReview
      ? 'Aguardar a decisão da vistoria em revisão antes de emitir novo Selo.'
      : eligible
        ? 'Ativo avaliado; manter acompanhamento preventivo.'
        : 'Aguardar próxima vistoria para base de consistência.',
    awaiting_review: awaitingReview,
    ai_confidence: Number((0.7 + (includedCount >= 2 ? 0.1 : 0)).toFixed(2)),
    needs_human_review: awaitingReview || assetScore >= 70 || blocking.length > 0,
  }

  return {
    assetScore,
    assetClassification,
    trend,
    eligible,
    awaitingReview,
    consistent,
    verdict,
  }
}

// ---------------------------------------------------------------------------
// Selo — valid_until = occurred_at + 12m (C4/D2), espelho do seal-service
// ---------------------------------------------------------------------------

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date)
  d.setMonth(d.getMonth() + months)
  return d
}

export function buildProfileRecomputeKey(equipmentId: string, index: number): string {
  return sha256Hex(`recompute|${equipmentId}|${index}|SNAPSHOT_CLOSED`)
}

export function configHashValue(): string {
  return configHash()
}

export function profileVersionValue(): string {
  return MOTOR_VERSIONS.profileVersion
}

export function schemaVersionValue(): string {
  return MOTOR_VERSIONS.schemaVersion
}

export function rubricVersionValue(): string {
  return MOTOR_VERSIONS.rubricVersion
}

export function promptVersionValue(): string {
  return MOTOR_VERSIONS.promptVersion
}

/** Verifica a coerência da fixture com o tipo de modo declarado (informacional). */
export type { OperationMode }