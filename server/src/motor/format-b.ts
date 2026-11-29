/**
 * format-b.ts — schema Zod do formato B (snake_case, exatamente o contrato
 * contracts-canonicos.md §1.1) e do veredito do perfil (§2.1) + parse com falha
 * estruturada se malformado.
 *
 * Fonte: JSON Schema `schema_version=format-b.1` (gemini-vistoria-v1.md §4) e
 * `responseJsonSchema` do perfil (gemini-perfil-v1.md §4). O guardião usa estes
 * schemas na borda (sanidade) — JSON válido ≠ semanticamente correto.
 */

import { z } from 'zod'

// ---------------------------------------------------------------------------
// Enums (C9/C1)
// ---------------------------------------------------------------------------

export const CLASSIFICATION_VALUES = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO'] as const
export const CONTEXT_VERDICT_VALUES = ['NORMAL', 'ATENCAO', 'CRITICO'] as const
export const TREND_VALUES = ['MELHORANDO', 'PIORANDO', 'ESTAVEL', 'INSUFICIENTE'] as const
export const HISTORY_FLAG_SEVERITY_VALUES = ['INFO', 'WARNING', 'CRITICAL'] as const

export const EVIDENCE_FLAG_VALUES = [
  'PHOTO_QUALITY_POOR_FRONT',
  'PHOTO_QUALITY_POOR_LATERAL',
  'PHOTO_QUALITY_POOR_SERIAL',
  'PHOTO_MISSING',
  'SERIAL_ILLEGIBLE',
  'OBSTRUCTION',
  'LOW_CONFIDENCE',
  'CONTEXT_PARTIAL',
] as const

/**
 * Catálogo de fatores do eixo A/B (Anexo A da rubrica) — o JSON Schema do prompt v1
 * usa UM enum combinado para `physical_condition` e `operational_compliance`.
 */
export const AXIS_CONDITION_FACTOR_VALUES = [
  'sem_anomalia_visivel',
  'desgaste_leve',
  'desgaste_moderado',
  'desgaste_severo',
  'vazamento_vestigio',
  'vazamento_ativo',
  'vazamento_critico',
  'corrosao_superficial',
  'corrosao_estrutural',
  'dano_estrutural_cosmetico',
  'dano_estrutural_funcional',
  'dano_estrutural_critico',
  'dano_componente_critico',
  'pneu_careca',
  'pneu_rasgado',
  'obstrucao_visual',
  'checklist_integra',
  'manutencao_atrasada',
  'manutencao_em_dia',
  'operador_nao_treinado',
  'epi_ausente',
  'estocagem_inadequada',
  'amarras_ausentes',
  'documentacao_desatualizada',
  'falha_critica_declarada',
] as const

/** Catálogo de fatores do eixo C (contexto). */
export const CONTEXT_FACTOR_VALUES = [
  'clima_normal',
  'clima_atencao',
  'clima_critico',
  'proximidade_agua',
  'risco_inundacao',
  'modo_campo',
  'modo_transporte',
  'telemetria_normal',
  'telemetria_anomalia',
  'dados_clima_indisponiveis',
  'dados_telemetria_indisponiveis',
] as const

// ---------------------------------------------------------------------------
// Formato B — vistoria (contrato §1.1)
// ---------------------------------------------------------------------------

export const axisConditionSchema = z.strictObject({
  verdict: z.enum(CLASSIFICATION_VALUES),
  factors: z.array(z.enum(AXIS_CONDITION_FACTOR_VALUES)),
  observations: z.array(z.string()),
})

export const axisContextSchema = z.strictObject({
  verdict: z.enum(CONTEXT_VERDICT_VALUES),
  factors: z.array(z.enum(CONTEXT_FACTOR_VALUES)),
  observations: z.array(z.string()),
})

export const formatBSchema = z.strictObject({
  riskScore: z.number().int().min(0).max(100),
  classification: z.enum(CLASSIFICATION_VALUES),
  axis: z.strictObject({
    physical_condition: axisConditionSchema,
    operational_compliance: axisConditionSchema,
    context: axisContextSchema,
  }),
  divergence: z.array(z.string()),
  evidence_flags: z.array(z.enum(EVIDENCE_FLAG_VALUES)),
  ai_confidence: z.number().min(0).max(1),
  needs_human_review: z.boolean(),
  recommendation: z.string(),
})

export type FormatB = z.infer<typeof formatBSchema>
export type FormatBAxis = FormatB['axis']
export type AxisVerdict = FormatBAxis['physical_condition']
export type ContextAxisVerdict = FormatBAxis['context']

export type FormatBParseResult =
  | { ok: true; data: FormatB }
  | { ok: false; error: { code: 'MALFORMED'; issues: string[]; raw: unknown } }

/** Parse do formato B com falha estruturada (o guardião usa para sanidade). */
export function parseFormatB(raw: unknown): FormatBParseResult {
  const result = formatBSchema.safeParse(raw)
  if (result.success) return { ok: true, data: result.data }
  return {
    ok: false,
    error: {
      code: 'MALFORMED',
      issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      raw,
    },
  }
}

// ---------------------------------------------------------------------------
// Perfil do equipamento (contrato §2.1)
// ---------------------------------------------------------------------------

export const axisSummaryEntrySchema = z.strictObject({
  trend: z.enum(TREND_VALUES),
  consistent: z.boolean(),
  observations: z.array(z.string()),
})

export const profileComplianceSchema = z.strictObject({
  consistent: z.boolean(),
  consistent_axis: z.array(z.string()),
  inconsistent_axis: z.array(z.string()),
  observations: z.array(z.string()),
})

export const historyFlagSchema = z.strictObject({
  code: z.string(),
  severity: z.enum(HISTORY_FLAG_SEVERITY_VALUES),
  detail: z.string(),
  blocking: z.boolean(),
})

export const profileSealSchema = z.strictObject({
  eligible: z.boolean(),
  reason: z.string(),
  blocking_flags: z.array(z.string()),
})

export const profileVerdictSchema = z.strictObject({
  asset_score: z.number().int().min(0).max(100),
  asset_classification: z.enum(CLASSIFICATION_VALUES),
  trend: z.enum(TREND_VALUES),
  trend_basis: z.string(),
  axis_summary: z.strictObject({
    physical_condition: axisSummaryEntrySchema,
    operational_compliance: axisSummaryEntrySchema,
    context: axisSummaryEntrySchema,
  }),
  compliance: profileComplianceSchema,
  history_flags: z.array(historyFlagSchema),
  seal: profileSealSchema,
  recommendation: z.string(),
  awaiting_review: z.boolean(),
  ai_confidence: z.number().min(0).max(1),
  needs_human_review: z.boolean(),
})

export type EquipmentProfileVerdict = z.infer<typeof profileVerdictSchema>
export type ProfileAxisSummaryEntry = z.infer<typeof axisSummaryEntrySchema>
export type ProfileCompliance = z.infer<typeof profileComplianceSchema>
export type ProfileHistoryFlag = z.infer<typeof historyFlagSchema>
export type ProfileSeal = z.infer<typeof profileSealSchema>

export type ProfileParseResult =
  | { ok: true; data: EquipmentProfileVerdict }
  | { ok: false; error: { code: 'MALFORMED'; issues: string[]; raw: unknown } }

/** Parse do veredito do perfil com falha estruturada. */
export function parseProfileVerdict(raw: unknown): ProfileParseResult {
  const result = profileVerdictSchema.safeParse(raw)
  if (result.success) return { ok: true, data: result.data }
  return {
    ok: false,
    error: {
      code: 'MALFORMED',
      issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      raw,
    },
  }
}
