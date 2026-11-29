/**
 * triggers.ts — derivação dos motivos que trouxeram a vistoria à revisão (C7).
 *
 * O frontend NÃO decide nada: apenas comunica fatos que o contrato já expõe
 * (`divergence[]`, `aiConfidence`, `riskScore`, `needsHumanReview`,
 * `evidence_flags`, `criticalFailuresCount` no portfólio e o checklist declarado).
 * No card do portfólio a contagem vem do contrato; no detalhe, é derivada do
 * checklist declarado (evidência bruta) usando o catálogo canônico C6.
 */

import type { EvidenceFlag, GeminiAnalysis, Inspection, PortfolioItem } from '../../lib/api'
import { CHECKLIST_ITEMS } from '../../lib/offline/checklist'

export type TriggerTone = 'warn' | 'danger' | 'neutral'

export interface TriggerDef {
  code: string
  label: string
  tone: TriggerTone
}

const EVIDENCE_FLAG_META: Record<EvidenceFlag, { label: string; tone: TriggerTone }> = {
  PHOTO_QUALITY_POOR_FRONT: { label: 'Qualidade baixa na foto frontal', tone: 'warn' },
  PHOTO_QUALITY_POOR_LATERAL: { label: 'Qualidade baixa na foto lateral', tone: 'warn' },
  PHOTO_QUALITY_POOR_SERIAL: { label: 'Qualidade baixa na placa do serial', tone: 'warn' },
  PHOTO_MISSING: { label: 'Foto ausente', tone: 'danger' },
  SERIAL_ILLEGIBLE: { label: 'Serial ilegível', tone: 'danger' },
  OBSTRUCTION: { label: 'Obstrução na foto', tone: 'warn' },
  LOW_CONFIDENCE: { label: 'Confiança baixa', tone: 'warn' },
  CONTEXT_PARTIAL: { label: 'Contexto parcial', tone: 'neutral' },
}

/** Nº de falhas críticas DECLARADAS no checklist (catálogo C6). Derivado no detalhe;
 *  no portfólio, o contrato já expõe `criticalFailuresCount`. */
export function criticalFailuresFromChecklist(checklist: Inspection['checklist']): number {
  if (!checklist) return 0
  const passedByCode = new Map(checklist.map((c) => [c.itemCode, c.passed]))
  return CHECKLIST_ITEMS.filter((item) => item.isCriticalFailure && passedByCode.get(item.itemCode) === false)
    .length
}

/** Motivos derivados do formato B (análise Gemini) — só fatos expostos pelo contrato. */
function analysisTriggers(analysis: GeminiAnalysis | undefined): TriggerDef[] {
  if (!analysis) return []
  const out: TriggerDef[] = []
  if (analysis.divergence.length > 0) {
    out.push({ code: 'DIVERGENCE', label: 'Divergência crítica', tone: 'danger' })
  }
  if (analysis.riskScore >= 70) {
    out.push({ code: 'RISK_HIGH', label: 'Risco alto', tone: 'danger' })
  }
  if (analysis.ai_confidence < 0.6) {
    out.push({ code: 'LOW_CONFIDENCE', label: 'Confiança baixa', tone: 'warn' })
  }
  if (analysis.needs_human_review) {
    out.push({ code: 'NEEDS_REVIEW', label: 'Revisão humana solicitada', tone: 'warn' })
  }
  for (const flag of analysis.evidence_flags) {
    const meta = EVIDENCE_FLAG_META[flag]
    out.push({ code: flag, label: meta.label, tone: meta.tone })
  }
  return out
}

/** Motivos derivados de um item do portfólio (campos que o contrato expõe no card). */
export function portfolioTriggers(item: PortfolioItem): TriggerDef[] {
  const out: TriggerDef[] = []
  if (item.divergence && item.divergence.length > 0) {
    out.push({ code: 'DIVERGENCE', label: 'Divergência crítica', tone: 'danger' })
  }
  if (item.criticalFailuresCount != null && item.criticalFailuresCount >= 1) {
    out.push({
      code: 'CRITICAL_FAILURE',
      label:
        item.criticalFailuresCount > 1
          ? `Falha crítica declarada (${item.criticalFailuresCount})`
          : 'Falha crítica declarada',
      tone: 'danger',
    })
  }
  if (item.riskScore != null && item.riskScore >= 70) {
    out.push({ code: 'RISK_HIGH', label: 'Risco alto', tone: 'danger' })
  }
  if (item.aiConfidence != null && item.aiConfidence < 0.6) {
    out.push({ code: 'LOW_CONFIDENCE', label: 'Confiança baixa', tone: 'warn' })
  }
  if (item.needsHumanReview) {
    out.push({ code: 'NEEDS_REVIEW', label: 'Revisão humana solicitada', tone: 'warn' })
  }
  return out
}

/** Motivos derivados do detalhe da vistoria (checklist declarado + formato B + flags de evidência). */
export function inspectionTriggers(ins: Inspection): TriggerDef[] {
  const out = analysisTriggers(ins.geminiAnalysis)
  if (criticalFailuresFromChecklist(ins.checklist) >= 1) {
    out.push({ code: 'CRITICAL_FAILURE', label: 'Falha crítica declarada', tone: 'danger' })
  }
  return out
}
