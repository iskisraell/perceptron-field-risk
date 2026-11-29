/**
 * guardian.ts — o GUARDIÃO DE FATOS (ADR-0001/0002/0003).
 *
 * O backend é guardião de fatos, NUNCA autor do score: veta por fato binário
 * (sanidade, invariantes semânticas, estado) e FORÇA `needs_human_review` por gatilhos
 * binários. O score do Gemini NUNCA é descartado nem alterado aqui — o guardião apenas
 * decide o destino (snapshot aceito vs PROCESSING_FAILED) e a prioridade de revisão.
 *
 * Veto (ok=false) ⇒ `PROCESSING_FAILED` (sem snapshot). Gatilhos de revisão ⇒
 * `needs_human_review=true` FORÇADO + `guardian_verdicts[]` (o snapshot é preservado).
 */

import { classifyScore, MOTOR_CONFIG } from './config'
import { parseFormatB, parseProfileVerdict } from './format-b'
import type { FormatB, FormatBAxis } from './format-b'
import type { EquipmentProfileVerdict } from './format-b'
import { checklistItemsCatalogSeed } from '../lib/checklist-catalog'

import type { ChecklistAxis, Classification, FinishReason, GuardianVerdict } from '../types/contracts'

// ---------------------------------------------------------------------------
// Fatos binários de anti-fraude — recebidos de quem tem os dados (evidência/sidecar)
// ---------------------------------------------------------------------------

export interface GuardianBinaryFact {
  type: 'PHASH_DUPLICATE' | 'GPS_DIVERGENT' | 'SERIAL_MISMATCH'
  detail?: string
}

// ---------------------------------------------------------------------------
// Divergência checklist declarado × veredito do Gemini (PARTE 2, S5a)
//
// O checklist do operador é binário (passed/failed) e é declarado por eixo no catálogo
// (`checklist-catalog.ts`). O backend compara por eixo contra o veredito do Gemini e
// materializa a divergência como FATO PRÓPRIO — separado do texto `divergence[]` do modelo.
// Regra dura (ADR-0001/0002): NUNCA altera o `riskScore` nem a classificação; força revisão.
// ---------------------------------------------------------------------------

/** Item do catálogo resolvido para o eixo + criticidade (fonte: checklist-catalog.ts). */
export interface ChecklistAnswerFact {
  itemCode: string
  axis: ChecklistAxis
  passed: boolean
  isCriticalFailure: boolean
}

/** Resposta binária crua como chega do operador (o eixo vem do catálogo). */
export interface GuardianChecklistAnswer {
  itemCode: string
  passed: boolean
}

export type ChecklistVisionDivergenceKind =
  /** Checklist do eixo sem falhas, mas o Gemini julgou o eixo ALTO/CRITICO. */
  | 'CHECKLIST_OK_VISION_ELEVATED'
  /** Checklist do eixo declara falha crítica, mas o Gemini julgou o eixo BAIXO/NORMAL. */
  | 'CHECKLIST_CRITICAL_FAIL_VISION_LOW'

export interface ChecklistVisionDivergence {
  axis: ChecklistAxis
  kind: ChecklistVisionDivergenceKind
  detail: string
}

const CHECKLIST_CATALOG_BY_CODE = new Map<string, (typeof checklistItemsCatalogSeed)[number]>(
  checklistItemsCatalogSeed.map((item) => [item.itemCode, item] as const),
)

/** Resolve as respostas binárias para eixo/criticidade via catálogo canônico (ignora código desconhecido). */
export function resolveChecklistAnswers(answers: readonly GuardianChecklistAnswer[]): ChecklistAnswerFact[] {
  const facts: ChecklistAnswerFact[] = []
  for (const answer of answers) {
    const item = CHECKLIST_CATALOG_BY_CODE.get(answer.itemCode)
    if (!item) continue
    facts.push({ itemCode: answer.itemCode, axis: item.axis, passed: answer.passed, isCriticalFailure: item.isCriticalFailure })
  }
  return facts
}

function axisSeverity(axis: ChecklistAxis, axisVerdicts: FormatBAxis): number {
  if (axis === 'PHYSICAL_CONDITION') return SEVERITY[axisVerdicts.physical_condition.verdict]
  if (axis === 'OPERATIONAL_COMPLIANCE') return SEVERITY[axisVerdicts.operational_compliance.verdict]
  const verdict = axisVerdicts.context.verdict
  return verdict === 'CRITICO' ? 2 : verdict === 'ATENCAO' ? 1 : 0
}

/**
 * Compara por eixo a resposta binária do checklist com o veredito do Gemini.
 * Regras conservadoras (só contradições binárias fortes):
 * - eixo sem falha declarada (todos passed) × veredito ALTO/CRITICO → divergência;
 * - eixo com falha CRÍTICA declarada × veredito BAIXO/NORMAL → divergência.
 * Retorna fatos próprios; não altera o score/classificação do modelo.
 */
export function detectChecklistVisionDivergence(
  answers: readonly ChecklistAnswerFact[],
  axisVerdicts: FormatBAxis,
): ChecklistVisionDivergence[] {
  const divergences: ChecklistVisionDivergence[] = []
  const axes: ChecklistAxis[] = ['PHYSICAL_CONDITION', 'OPERATIONAL_COMPLIANCE', 'CONTEXT']

  for (const axis of axes) {
    const items = answers.filter((answer) => answer.axis === axis)
    if (items.length === 0) continue

    const allPassed = items.every((item) => item.passed)
    const criticalFailed = items.filter((item) => !item.passed && item.isCriticalFailure)
    const severity = axisSeverity(axis, axisVerdicts)

    if (allPassed && severity >= SEVERITY.ALTO) {
      divergences.push({
        axis,
        kind: 'CHECKLIST_OK_VISION_ELEVATED',
        detail: `checklist do eixo ${axis} sem falhas declaradas, mas o Gemini julgou o eixo no nível ALTO/CRITICO`,
      })
    }
    if (criticalFailed.length > 0 && severity <= SEVERITY.BAIXO) {
      divergences.push({
        axis,
        kind: 'CHECKLIST_CRITICAL_FAIL_VISION_LOW',
        detail: `checklist do eixo ${axis} declara falha crítica (${criticalFailed.map((item) => item.itemCode).join(', ')}), mas o Gemini julgou o eixo BAIXO/NORMAL`,
      })
    }
  }

  return divergences
}

// ---------------------------------------------------------------------------
// Vistoria
// ---------------------------------------------------------------------------

export interface GuardianVistoriaInput {
  /** Texto bruto do Gemini (ainda não validado) — pode ser `undefined` se o JSON não parseou. */
  raw: unknown
  finishReason: FinishReason
  /** Falhas críticas DECLARADAS no checklist (is_critical_failure do catálogo). */
  criticalFailuresCount?: number
  /** Fatos binários de anti-fraude (phash duplicado, serial não autêntico, GPS divergente). */
  facts?: GuardianBinaryFact[]
  /** Respostas binárias do checklist do operador (comparadas por eixo com o veredito do Gemini). */
  checklist?: readonly GuardianChecklistAnswer[]
  threshold?: number
}

export interface GuardianVistoriaOutput {
  /** false = sanidade falhou → PROCESSING_FAILED (sem snapshot; `gemini_analyses` preservada). */
  ok: boolean
  formatB: FormatB | null
  guardian_verdicts: GuardianVerdict[]
  /** FORÇADO pelo guardião (nunca o valor cru do modelo sozinho). */
  needs_human_review: boolean
  critical_failures_count: number
  /** Divergências checklist × veredito por eixo — fato próprio, separado do texto do modelo. */
  checklist_vision_divergence: ChecklistVisionDivergence[]
  /** Trilha de auditoria legível (fatos que decidiram o resultado). */
  reasons: string[]
}

const SEVERITY: Record<Classification, number> = { BAIXO: 0, MODERADO: 1, ALTO: 2, CRITICO: 3 }

function isConditionAxisVerdict(v: unknown): v is Classification {
  return v === 'BAIXO' || v === 'MODERADO' || v === 'ALTO' || v === 'CRITICO'
}

/**
 * Guarda a saída da vistoria. Ordem de avaliação:
 * 1) parse (Zod estrito) → malformado = veto;
 * 2) finishReason OK;
 * 3) sanidade: classificação consistente com o riskScore (faixas);
 * 4) invariantes semânticas (rubric-vistoria.md §4.2): A/B CRITICO⇒≥70, C CRITICO⇒≥50,
 *    nenhum eixo pior que MODERADO⇒<70;
 * 5) gatilhos de revisão humana obrigatória (fatos binários + ai_confidence + score).
 */
export function guardVistoria(input: GuardianVistoriaInput): GuardianVistoriaOutput {
  const reasons: string[] = []
  const verdicts: GuardianVerdict[] = []
  const threshold = input.threshold ?? MOTOR_CONFIG.ai.confidenceReviewThreshold

  // 1) Parse do formato B (falha estruturada se malformado).
  const parsed = parseFormatB(input.raw)
  if (!parsed.ok) {
    return {
      ok: false,
      formatB: null,
      guardian_verdicts: [],
      needs_human_review: true,
      critical_failures_count: input.criticalFailuresCount ?? 0,
      checklist_vision_divergence: [],
      reasons: [`formato B malformado: ${parsed.error.issues.join('; ') || 'resposta não é um objeto JSON'}`],
    }
  }
  const b = parsed.data

  // 2) finishReason.
  if (input.finishReason !== 'OK') {
    return {
      ok: false,
      formatB: b,
      guardian_verdicts: [],
      needs_human_review: true,
      critical_failures_count: input.criticalFailuresCount ?? 0,
      checklist_vision_divergence: [],
      reasons: [`finishReason=${input.finishReason} (esperado OK)`],
    }
  }

  // 3) Sanidade: faixas de riskScore/ai_confidence já são garantidas pelo Zod; a
  //    classificação precisa ser consistente com o score (fato binário da rubrica §4.1).
  const expectedClassification = classifyScore(b.riskScore)
  if (b.classification !== expectedClassification) {
    return {
      ok: false,
      formatB: b,
      guardian_verdicts: [],
      needs_human_review: true,
      critical_failures_count: input.criticalFailuresCount ?? 0,
      checklist_vision_divergence: [],
      reasons: [`classification=${b.classification} inconsistente com riskScore=${b.riskScore} (esperado ${expectedClassification})`],
    }
  }

  // 4) Invariantes semânticas (§4.2) — violação é veto.
  const sevA = SEVERITY[b.axis.physical_condition.verdict]
  const sevB = SEVERITY[b.axis.operational_compliance.verdict]
  const ctx = b.axis.context.verdict
  if ((sevA >= SEVERITY.CRITICO || sevB >= SEVERITY.CRITICO) && b.riskScore < 70) {
    return veto(b, input, `eixo A/B CRITICO exige riskScore>=70 (atual ${b.riskScore})`)
  }
  if (ctx === 'CRITICO' && b.riskScore < 50) {
    return veto(b, input, `eixo C (contexto) CRITICO exige riskScore>=50 (atual ${b.riskScore})`)
  }
  if (Math.max(sevA, sevB) <= SEVERITY.MODERADO && b.riskScore >= 70) {
    return veto(b, input, `nenhum eixo A/B pior que MODERADO exige riskScore<70 (atual ${b.riskScore})`)
  }

  // 5) Gatilhos de revisão humana obrigatória (nunca altera o score do Gemini).
  let needsHumanReview = b.needs_human_review
  const criticalFailuresCount = input.criticalFailuresCount ?? 0

  if (criticalFailuresCount >= 1) {
    needsHumanReview = true
    verdicts.push('CRITICAL_FAILURE')
    reasons.push(`falha crítica declarada no checklist (${criticalFailuresCount})`)
  }
  if (b.divergence.length > 0) {
    needsHumanReview = true
    reasons.push(`divergence[] não-vazio (${b.divergence.length})`)
  }
  if (b.ai_confidence < threshold) {
    needsHumanReview = true
    verdicts.push('LOW_EVIDENCE_CONFIDENCE') // aposentado como gate (C7); mantido como fato para auditoria
    reasons.push(`ai_confidence=${b.ai_confidence} < threshold ${threshold}`)
  }
  if (b.riskScore >= 70) {
    needsHumanReview = true
    reasons.push(`riskScore=${b.riskScore} >= 70`)
  }
  for (const fact of input.facts ?? []) {
    needsHumanReview = true
    verdicts.push(fact.type)
    reasons.push(`fato binário: ${fact.type}${fact.detail ? ` (${fact.detail})` : ''}`)
  }

  // 5.1) Divergência checklist × veredito por eixo — FATO próprio do backend (PARTE 2).
  //      Nunca altera o score; apenas força revisão humana quando há contradição.
  const checklistVisionDivergence = detectChecklistVisionDivergence(
    resolveChecklistAnswers(input.checklist ?? []),
    b.axis,
  )
  if (checklistVisionDivergence.length > 0) {
    needsHumanReview = true
    verdicts.push('CHECKLIST_VISION_DIVERGENT')
    for (const divergence of checklistVisionDivergence) {
      reasons.push(`divergência checklist × visão (${divergence.kind}) no eixo ${divergence.axis}`)
    }
  }

  return {
    ok: true,
    formatB: b,
    guardian_verdicts: verdicts,
    needs_human_review: needsHumanReview,
    critical_failures_count: criticalFailuresCount,
    checklist_vision_divergence: checklistVisionDivergence,
    reasons,
  }
}

function veto(b: FormatB, input: GuardianVistoriaInput, reason: string): GuardianVistoriaOutput {
  return {
    ok: false,
    formatB: b,
    guardian_verdicts: [],
    needs_human_review: true,
    critical_failures_count: input.criticalFailuresCount ?? 0,
    checklist_vision_divergence: [],
    reasons: [reason],
  }
}

// ---------------------------------------------------------------------------
// Perfil do equipamento (guardião do estágio 2 — perfil-equipamento.md §4.2)
// ---------------------------------------------------------------------------

export interface GuardianProfileWindowFacts {
  included_count: number
  min_for_trend: number
  min_for_eligibility: number
}

export interface GuardianProfileInput {
  /** Texto bruto do Gemini (veredito do perfil ainda não validado). */
  raw: unknown
  finishReason: FinishReason
  window: GuardianProfileWindowFacts
  /** true quando o payload declarou `latest_pending_review` (awaiting_review exige o fato). */
  hasLatestPendingReview: boolean
  threshold?: number
}

export interface GuardianProfileOutput {
  ok: boolean
  verdict: EquipmentProfileVerdict | null
  /** FORÇADO pelo guardião (C7 vale para o perfil também — perfil-equipamento.md §8). */
  needs_human_review: boolean
  reasons: string[]
}

/**
 * Guarda o veredito do perfil. Vetoes binários (perfil-equipamento.md §4.2):
 * - JSON inválido / enums inválidos / finishReason != OK;
 * - `asset_score` fora de 0–100 e classificação inconsistente (mesma regra da vistoria);
 * - `trend != INSUFICIENTE` com janela < MIN_FOR_TREND (fato derivado);
 * - `seal.eligible=true` com `history_flags[].blocking=true` declarado (auto-contradição);
 * - `seal.eligible=true` com janela < MIN_FOR_ELIGIBILITY;
 * - `awaiting_review=true` sem `latest_pending_review` (fato ausente).
 */
export function guardProfile(input: GuardianProfileInput): GuardianProfileOutput {
  const reasons: string[] = []
  const threshold = input.threshold ?? MOTOR_CONFIG.ai.confidenceReviewThreshold

  const parsed = parseProfileVerdict(input.raw)
  if (!parsed.ok) {
    return {
      ok: false,
      verdict: null,
      needs_human_review: true,
      reasons: [`veredito do perfil malformado: ${parsed.error.issues.join('; ') || 'resposta não é um objeto JSON'}`],
    }
  }
  const v = parsed.data

  if (input.finishReason !== 'OK') {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: [`finishReason=${input.finishReason} (esperado OK)`],
    }
  }

  const expectedClassification = classifyScore(v.asset_score)
  if (v.asset_classification !== expectedClassification) {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: [`asset_classification=${v.asset_classification} inconsistente com asset_score=${v.asset_score} (esperado ${expectedClassification})`],
    }
  }

  if (v.trend !== 'INSUFICIENTE' && input.window.included_count < input.window.min_for_trend) {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: [`trend=${v.trend} exige >= ${input.window.min_for_trend} pontos; janela tem ${input.window.included_count}`],
    }
  }

  const blockingFlags = v.history_flags.filter((h) => h.blocking)
  if (v.seal.eligible && blockingFlags.length > 0) {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: [`seal.eligible=true contradiz history_flags bloqueantes: ${blockingFlags.map((h) => h.code).join(', ')}`],
    }
  }
  if (v.seal.eligible && input.window.included_count < input.window.min_for_eligibility) {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: [`seal.eligible=true exige >= ${input.window.min_for_eligibility} vistorias; janela tem ${input.window.included_count}`],
    }
  }
  if (v.awaiting_review && !input.hasLatestPendingReview) {
    return {
      ok: false,
      verdict: v,
      needs_human_review: true,
      reasons: ['awaiting_review=true sem latest_pending_review no payload (fato ausente)'],
    }
  }

  // Revisão humana forçada (não veta o veredito — preserva e re-rota).
  let needsHumanReview = v.needs_human_review
  if (v.ai_confidence < threshold) {
    needsHumanReview = true
    reasons.push(`ai_confidence=${v.ai_confidence} < threshold ${threshold}`)
  }
  if (v.awaiting_review) {
    needsHumanReview = true
    reasons.push('awaiting_review=true (vistoria mais recente em revisão humana)')
  }
  if (blockingFlags.length > 0) {
    needsHumanReview = true
    reasons.push(`history_flags bloqueantes: ${blockingFlags.map((h) => h.code).join(', ')}`)
  }

  return { ok: true, verdict: v, needs_human_review: needsHumanReview, reasons }
}
