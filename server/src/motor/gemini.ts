/**
 * gemini.ts — cliente do Gemini (estágios 1 e 2 do motor) com interface de provider.
 *
 * Fronteira (ADR-0001): o Gemini é o DECISION MAKER do score de vistoria (formato B) e do
 * veredito do perfil do equipamento. Este módulo NUNCA compõe pesos — apenas entrega as
 * entradas (prompt resolvido + fotos + generation config) e devolve a saída crua do modelo.
 * O guardião de fatos (guardian.ts) valida a saída na borda.
 *
 * DOIS MODOS:
 * - REAL (live dev/sandbox — P0.6): usa `@google/genai` com `GEMINI_API_KEY` (lida do
 *   ambiente em runtime, nunca hardcoded) E `MOTOR_LIVE_MODE=1`. Consome cota/pagamento —
 *   o teto por execução (≤5 vistorias) e a estimativa+confirmação estão em `config.ts`
 *   (`assertLiveRunAllowed`) e em `contracts-canonicos.md` §8. Usa structured output
 *   (responseMimeType=application/json + responseSchema) e os generation_config canônicos
 *   (temperature/topP/seed — P3/C5). Resultado live NUNCA vira golden test.
 * - MOCK (default em dev, SEM `MOTOR_LIVE_MODE`): determinístico — retorna as respostas do
 *   golden set (`docs/design/rubric-test-cases.md`) por cenário, e um formato B genérico
 *   válido caso contrário. Nunca toca rede. Garante demo determinístico mesmo com uma
 *   `GEMINI_API_KEY` setada por engano.
 *
 * API do SDK verificada em `@google/genai` v2.17.1 (context7 + node_modules): `GoogleGenAI`,
 * `Type`, `createPartFromUri`, `config.systemInstruction`, `config.responseMimeType`,
 * `config.responseSchema`, `config.temperature/topP/seed`, `config.thinkingConfig`,
 * resposta com `text`, `candidates[0].finishReason`, `modelVersion`.
 */

import { GoogleGenAI, Type, ThinkingLevel, createPartFromUri } from '@google/genai'

import { DEFAULT_MODEL, DEFAULT_PROFILE_MODEL, GENERATION_CONFIG, PROFILE_GENERATION_CONFIG, classifyScore, isLiveModeEnabled } from './config'
import type { GenerationConfig } from '../types/contracts'
import { CONTEXT_FACTOR_VALUES, CONTEXT_VERDICT_VALUES, CLASSIFICATION_VALUES, EVIDENCE_FLAG_VALUES, AXIS_CONDITION_FACTOR_VALUES, TREND_VALUES, HISTORY_FLAG_SEVERITY_VALUES } from './format-b'
import type { FormatB, EquipmentProfileVerdict } from './format-b'
import type { PerfilPromptPayload, ResolvedPrompt, VistoriaPromptInput } from './prompts'
import type { EvidenceSlot, FinishReason } from '../types/contracts'

// ---------------------------------------------------------------------------
// Schemas JSON (structured output) — espelho do contrato (C10)
//
// `schema_version=format-b.1` (gemini-vistoria-v1.md §4) e o `responseJsonSchema` do
// perfil (gemini-perfil-v1.md §4). Construídos com o enum `Type` do SDK. A validação
// SEMÂNTICA continua no guardião via Zod (format-b.ts) — o responseSchema é projeção.
// ---------------------------------------------------------------------------

const axisConditionSchemaJson = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: ['verdict', 'factors', 'observations'],
  properties: {
    verdict: { type: Type.STRING, enum: CLASSIFICATION_VALUES },
    factors: { type: Type.ARRAY, items: { type: Type.STRING, enum: AXIS_CONDITION_FACTOR_VALUES } },
    observations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
} as const

const axisContextSchemaJson = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: ['verdict', 'factors', 'observations'],
  properties: {
    verdict: { type: Type.STRING, enum: CONTEXT_VERDICT_VALUES },
    factors: { type: Type.ARRAY, items: { type: Type.STRING, enum: CONTEXT_FACTOR_VALUES } },
    observations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
} as const

/** Formato B — schema JSON completo da vistoria (`schema_version=format-b.1`). */
export const FORMAT_B_JSON_SCHEMA = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: [
    'riskScore',
    'classification',
    'axis',
    'divergence',
    'evidence_flags',
    'ai_confidence',
    'needs_human_review',
    'recommendation',
  ],
  properties: {
    riskScore: { type: Type.INTEGER, minimum: 0, maximum: 100 },
    classification: { type: Type.STRING, enum: CLASSIFICATION_VALUES },
    axis: {
      type: Type.OBJECT,
      additionalProperties: false,
      required: ['physical_condition', 'operational_compliance', 'context'],
      properties: {
        physical_condition: axisConditionSchemaJson,
        operational_compliance: axisConditionSchemaJson,
        context: axisContextSchemaJson,
      },
    },
    divergence: { type: Type.ARRAY, items: { type: Type.STRING } },
    evidence_flags: { type: Type.ARRAY, items: { type: Type.STRING, enum: EVIDENCE_FLAG_VALUES } },
    ai_confidence: { type: Type.NUMBER, minimum: 0, maximum: 1 },
    needs_human_review: { type: Type.BOOLEAN },
    recommendation: { type: Type.STRING },
  },
} as const

const axisSummaryEntryJson = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: ['trend', 'consistent', 'observations'],
  properties: {
    trend: { type: Type.STRING, enum: TREND_VALUES },
    consistent: { type: Type.BOOLEAN },
    observations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
} as const

const historyFlagJson = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: ['code', 'severity', 'detail', 'blocking'],
  properties: {
    code: { type: Type.STRING },
    severity: { type: Type.STRING, enum: HISTORY_FLAG_SEVERITY_VALUES },
    detail: { type: Type.STRING },
    blocking: { type: Type.BOOLEAN },
  },
} as const

/** Perfil do equipamento — schema JSON de saída (`profile_version=perfil-v1`). */
export const PROFILE_JSON_SCHEMA = {
  type: Type.OBJECT,
  additionalProperties: false,
  required: [
    'asset_score',
    'asset_classification',
    'trend',
    'trend_basis',
    'axis_summary',
    'compliance',
    'history_flags',
    'seal',
    'recommendation',
    'awaiting_review',
    'ai_confidence',
    'needs_human_review',
  ],
  properties: {
    asset_score: { type: Type.INTEGER, minimum: 0, maximum: 100 },
    asset_classification: { type: Type.STRING, enum: CLASSIFICATION_VALUES },
    trend: { type: Type.STRING, enum: TREND_VALUES },
    trend_basis: { type: Type.STRING },
    axis_summary: {
      type: Type.OBJECT,
      additionalProperties: false,
      required: ['physical_condition', 'operational_compliance', 'context'],
      properties: {
        physical_condition: axisSummaryEntryJson,
        operational_compliance: axisSummaryEntryJson,
        context: axisSummaryEntryJson,
      },
    },
    compliance: {
      type: Type.OBJECT,
      additionalProperties: false,
      required: ['consistent', 'consistent_axis', 'inconsistent_axis', 'observations'],
      properties: {
        consistent: { type: Type.BOOLEAN },
        consistent_axis: { type: Type.ARRAY, items: { type: Type.STRING } },
        inconsistent_axis: { type: Type.ARRAY, items: { type: Type.STRING } },
        observations: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
    history_flags: { type: Type.ARRAY, items: historyFlagJson },
    seal: {
      type: Type.OBJECT,
      additionalProperties: false,
      required: ['eligible', 'reason', 'blocking_flags'],
      properties: {
        eligible: { type: Type.BOOLEAN },
        reason: { type: Type.STRING },
        blocking_flags: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
    },
    recommendation: { type: Type.STRING },
    awaiting_review: { type: Type.BOOLEAN },
    ai_confidence: { type: Type.NUMBER, minimum: 0, maximum: 1 },
    needs_human_review: { type: Type.BOOLEAN },
  },
} as const

// ---------------------------------------------------------------------------
// Tipos de entrada/saída da interface de provider
// ---------------------------------------------------------------------------

/** Foto anexada à chamada da vistoria (slots FRONT_VIEW/LATERAL_VIEW/SERIAL_PLATE — C3). */
export interface VistoriaPhoto {
  slot: EvidenceSlot
  uri: string
  mimeType: string
  /** Base64 da foto para envio INLINE (dev sem S3 real — LocalDevStorage). */
  data?: string
}

/** Cenários do golden set (rubric-test-cases.md) usados no mock determinístico. */
export type MockVistoriaScenario =
  | 'C1'
  | 'C2'
  | 'C3'
  | 'C4'
  | 'C5'
  | 'C6'
  | 'C7'
  | 'C8'
  | 'C9'
  | 'C10'
  | 'C11'
  | 'GENERIC'

/** Cenário do mock do perfil (não há golden set de perfil; usa janela + genérico válido). */
export type MockPerfilScenario = 'GENERIC'

/** Injeta falha no mock para exercitar o veto do guardião (testes/pipeline). */
export interface MockFailure {
  finishReason?: FinishReason
  malformed?: boolean
}

export interface VistoriaAnalysisInput {
  /** Prompt resolvido (system verbatim + user preenchido) — C5. */
  prompt: ResolvedPrompt
  /** Entradas da vistoria — usadas para detectar o cenário no mock. */
  promptInput: VistoriaPromptInput
  photos: VistoriaPhoto[]
  model?: string
  generationConfig?: GenerationConfig
  /** Override explícito do cenário no mock (dev/testes). */
  mockScenario?: MockVistoriaScenario
  /** Injeta falha no mock (testes). */
  mockFailure?: MockFailure
}

export interface VistoriaAnalysisResult {
  /** Objeto JSON parseado (formato B) ou o texto cru quando o parse falhou. */
  raw: unknown
  /** Texto bruto da resposta (trilha/auditoria — vai para raw_response como string se não-JSON). */
  text: string
  finishReason: FinishReason
  model: string
  modelVersion: string | null
  /** true = resposta veio do mock determinístico (sem GEMINI_API_KEY). */
  mock: boolean
}

export interface PerfilAnalysisInput {
  prompt: ResolvedPrompt
  payload: PerfilPromptPayload
  model?: string
  generationConfig?: GenerationConfig
  mockScenario?: MockPerfilScenario
  mockFailure?: MockFailure
}

export interface PerfilAnalysisResult {
  raw: unknown
  text: string
  finishReason: FinishReason
  model: string
  modelVersion: string | null
  mock: boolean
}

/** Interface comum — permite injetar provider em testes e trocar mock/real em runtime. */
export interface GeminiProvider {
  readonly mock: boolean
  analyzeVistoria(input: VistoriaAnalysisInput): Promise<VistoriaAnalysisResult>
  analyzePerfil(input: PerfilAnalysisInput): Promise<PerfilAnalysisResult>
}

// ---------------------------------------------------------------------------
// Mapa finishReason do provider → enum canônico (schema-sql §3.3)
// ---------------------------------------------------------------------------

function mapFinishReason(reason: string | undefined): FinishReason {
  switch (reason) {
    case 'STOP':
      return 'OK'
    case 'MAX_TOKENS':
      return 'MAX_TOKENS'
    case 'SAFETY':
      return 'SAFETY'
    case 'RECITATION':
      return 'RECITATION'
    default:
      return 'OTHER'
  }
}

/** Limpa code fences/BOM e tenta parsear o JSON da resposta. Falha → devolve o texto cru. */
function parseJsonText(text: string): unknown {
  const cleaned = text
    .replace(/^﻿/, '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim()
  try {
    return JSON.parse(cleaned) as unknown
  } catch {
    return cleaned
  }
}

function textFromResponse(response: { text?: string }): string {
  return response.text ?? ''
}

// ---------------------------------------------------------------------------
// MOCK determinístico — golden set (rubric-test-cases.md)
//
// Valores concretos escolhidos DENTRO das faixas esperadas de cada caso e que
// satisfazem as invariantes de sanidade do guardião (eixo A/B CRITICO ⇒ score>=70,
// eixo C CRITICO ⇒ score>=50, classificação ↔ score). O mock NUNCA é o gate — o
// guardião continua sendo a fronteira em ambos os modos.
// ---------------------------------------------------------------------------

const C1: FormatB = {
  riskScore: 22,
  classification: 'BAIXO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['pintura íntegra, sem dano visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['clima sem agravantes'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.88,
  needs_human_review: false,
  recommendation: 'Manutenção preventiva mantida; sem ação corretiva.',
}

const C2: FormatB = {
  riskScore: 62,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['nenhuma mancha de óleo visível nas fotos (observado)'] },
    operational_compliance: { verdict: 'ALTO', factors: ['falha_critica_declarada'], observations: ['vazamento declarado como FALHA (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: ['checklist declara vazamento crítico, mas nenhuma das 3 fotos mostra mancha, gotejamento ou película oleosa'],
  evidence_flags: ['LOW_CONFIDENCE'],
  ai_confidence: 0.62,
  needs_human_review: true,
  recommendation: 'Revisão humana obrigatória para confirmar o vazamento declarado.',
}

const C3: FormatB = {
  riskScore: 66,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'ALTO', factors: ['vazamento_ativo'], observations: ['mancha oleosa no solo sob o motor e gotejamento ativo (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['vazamento declarado como OK (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: ['checklist declara sem vazamento, mas a imagem frontal mostra vazamento ativo de óleo'],
  evidence_flags: [],
  ai_confidence: 0.78,
  needs_human_review: true,
  recommendation: 'Vazamento ativo detectado; revisão humana e ação corretiva.',
}

const C4: FormatB = {
  riskScore: 20,
  classification: 'BAIXO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['frontal não verificado por baixa qualidade (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: [],
  evidence_flags: ['PHOTO_QUALITY_POOR_FRONT', 'SERIAL_ILLEGIBLE'],
  ai_confidence: 0.48,
  needs_human_review: true,
  recommendation: 'Reenviar fotos com melhor qualidade e serial legível.',
}

const C5: FormatB = {
  riskScore: 64,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'ALTO', factors: ['manutencao_atrasada'], observations: ['manutenção preventiva atrasada (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.8,
  needs_human_review: false,
  recommendation: 'Regularizar manutenção preventiva antes do próximo ciclo.',
}

const C6: FormatB = {
  riskScore: 62,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'CRITICO', factors: ['clima_critico', 'risco_inundacao'], observations: ['tempestade e risco de inundação alto (Open-Meteo CRITICAL)'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.78,
  needs_human_review: false,
  recommendation: 'Evitar operação durante a tempestade; reavaliar após o clima.',
}

const C7: FormatB = {
  riskScore: 64,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'ALTO', factors: ['amarras_ausentes', 'falha_critica_declarada'], observations: ['amarras/retenção ausentes (declarado)'] },
    context: { verdict: 'ATENCAO', factors: ['modo_transporte', 'clima_atencao'], observations: ['transporte em deslocamento com chuva leve'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.78,
  needs_human_review: false,
  recommendation: 'Corrigir amarras antes do transporte.',
}

const C8: FormatB = {
  riskScore: 55,
  classification: 'MODERADO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'CRITICO', factors: ['telemetria_anomalia'], observations: ['temp do motor 118 °C (telemetria CRITICAL)'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.8,
  needs_human_review: false,
  recommendation: 'Verificar temperatura do motor antes da próxima operação.',
}

const C9: FormatB = {
  riskScore: 22,
  classification: 'BAIXO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'ATENCAO', factors: ['dados_clima_indisponiveis'], observations: ['sem dados de clima — ATENCAO default'] },
  },
  divergence: [],
  evidence_flags: ['CONTEXT_PARTIAL'],
  ai_confidence: 0.7,
  needs_human_review: false,
  recommendation: 'Operação sem agravantes aparentes.',
}

const C10: FormatB = {
  riskScore: 82,
  classification: 'ALTO',
  axis: {
    physical_condition: { verdict: 'CRITICO', factors: ['corrosao_estrutural', 'dano_estrutural_critico'], observations: ['corrosão estrutural com perda de seção no chassi e trinca visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: ['checklist declara OK, mas a imagem frontal mostra corrosão estrutural com perda de seção no chassi'],
  evidence_flags: [],
  ai_confidence: 0.78,
  needs_human_review: true,
  recommendation: 'Parar operação e realizar reparo estrutural.',
}

const C11: FormatB = {
  riskScore: 18,
  classification: 'BAIXO',
  axis: {
    physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['sem dano visível (observado)'] },
    operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['todos os itens OK (declarado)'] },
    context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
  },
  divergence: [],
  evidence_flags: [],
  ai_confidence: 0.85,
  needs_human_review: false,
  recommendation: 'Sem ação imediata.',
}

/** Golden set (C12 é a re-execução de C1 — determinismo; o mapa cobre C1..C11). */
const MOCK_VISTORIA_RESPONSES: Record<Exclude<MockVistoriaScenario, 'GENERIC'>, FormatB> = {
  C1,
  C2,
  C3,
  C4,
  C5,
  C6,
  C7,
  C8,
  C9,
  C10,
  C11,
}

/** Itens críticos do catálogo v1 (contracts-canonicos §4) — usados para detectar o cenário no mock. */
const CRITICAL_CHECKLIST_ITEMS = new Set(['MAINTENANCE_UP_TO_DATE', 'NO_VISIBLE_LEAK', 'SECURE_LASHING'])

/**
 * Detecta o cenário do golden set a partir das entradas da vistoria (determinístico).
 * Cenários que dependem da VISÃO (C3, C4, C10, C11) exigem override explícito via
 * `mockScenario` — o mock não "inventa" o que a foto mostra.
 */
export function detectMockScenario(input: VistoriaPromptInput): MockVistoriaScenario {
  const failed = new Set(input.checklist.filter((c) => !c.passed).map((c) => c.item_code))
  const hasFailedCritical = [...failed].some((code) => CRITICAL_CHECKLIST_ITEMS.has(code))
  const weatherRisk = input.weather?.weather_risk_level ?? 'ATTENTION'
  const telemetryAnomaly = input.telemetry?.anomaly_level ?? null

  if (telemetryAnomaly === 'CRITICAL') return 'C8'
  if (weatherRisk === 'CRITICAL') return 'C6'
  if (input.operationMode === 'TRANSPORTE' && failed.has('SECURE_LASHING')) return 'C7'
  if (failed.has('NO_VISIBLE_LEAK')) return 'C2'
  if (failed.has('MAINTENANCE_UP_TO_DATE')) return 'C5'
  if (hasFailedCritical) return 'C2'
  if (input.weather == null) return 'C9'
  return 'C1'
}

function mockVistoriaResult(scenario: MockVistoriaScenario, input: VistoriaAnalysisInput): VistoriaAnalysisResult {
  const target = scenario === 'GENERIC' ? C1 : MOCK_VISTORIA_RESPONSES[scenario]
  const finishReason = input.mockFailure?.finishReason ?? 'OK'
  if (input.mockFailure?.malformed) {
    const text = 'isso não é um JSON válido'
    return { raw: text, text, finishReason, model: input.model ?? DEFAULT_MODEL, modelVersion: null, mock: true }
  }
  const text = JSON.stringify(target)
  return { raw: target, text, finishReason, model: input.model ?? DEFAULT_MODEL, modelVersion: null, mock: true }
}

// ---------------------------------------------------------------------------
// Mock do perfil — veredito determinístico derivado da janela (sem re-análise de foto).
//
// Regras do guardião respeitadas (perfil-equipamento.md §4.2):
// - janela < MIN_FOR_TREND ⇒ trend=INSUFICIENTE;
// - janela < MIN_FOR_ELIGIBILITY ⇒ seal.eligible=false;
// - awaiting_review=true apenas quando há latest_pending_review no payload;
// - asset_score ancorado no score de vistoria mais recente (nunca "inventa").
// ---------------------------------------------------------------------------

function mockPerfilResult(input: PerfilAnalysisInput): PerfilAnalysisResult {
  const finishReason = input.mockFailure?.finishReason ?? 'OK'
  if (input.mockFailure?.malformed) {
    const text = 'não é um veredito de perfil válido'
    return { raw: text, text, finishReason, model: input.model ?? DEFAULT_PROFILE_MODEL, modelVersion: null, mock: true }
  }

  const p = input.payload
  const { included_count, min_for_trend, min_for_eligibility } = p.window_policy
  const inspections = p.inspections
  const latest = inspections[inspections.length - 1] // payload ordenado por occurred_at asc
  const anchor = latest?.risk_score ?? 0
  const assetScore = anchor
  const assetClassification = classifyScore(assetScore)

  const enoughTrend = included_count >= min_for_trend
  const enoughEligibility = included_count >= min_for_eligibility
  const first = inspections[0]

  const trend: EquipmentProfileVerdict['trend'] = !enoughTrend
    ? 'INSUFICIENTE'
    : first
      ? anchor < first.risk_score
        ? 'MELHORANDO'
        : anchor > first.risk_score
          ? 'PIORANDO'
          : 'ESTAVEL'
      : 'INSUFICIENTE'

  const trendBasis = enoughTrend
    ? `${included_count} pontos (${inspections.map((i) => i.occurred_at.slice(0, 7)).join(', ')})`
    : `${included_count} ponto(s) — sem base temporal para tendência`

  const axisEntry = (axisTrend: EquipmentProfileVerdict['trend']): EquipmentProfileVerdict['axis_summary']['physical_condition'] => ({
    trend: axisTrend,
    consistent: enoughTrend,
    observations: [],
  })

  const awaitingReview = p.latest_pending_review != null
  const eligible = enoughEligibility && assetScore < 70 && !awaitingReview
  const sealReason = !enoughEligibility
    ? `base insuficiente (${included_count}/${min_for_eligibility} vistorias mínimas)`
    : assetScore >= 70
      ? `score do ativo elevado (${assetScore})`
      : awaitingReview
        ? 'vistoria mais recente aguardando revisão humana'
        : 'ativo qualificado pela janela analisada'

  const verdict: EquipmentProfileVerdict = {
    asset_score: assetScore,
    asset_classification: assetClassification,
    trend,
    trend_basis: trendBasis,
    axis_summary: {
      physical_condition: axisEntry(trend),
      operational_compliance: axisEntry(enoughTrend ? 'ESTAVEL' : 'INSUFICIENTE'),
      context: axisEntry(enoughTrend ? 'ESTAVEL' : 'INSUFICIENTE'),
    },
    compliance: {
      consistent: enoughTrend,
      consistent_axis: enoughTrend ? ['physical_condition', 'operational_compliance', 'context'] : [],
      inconsistent_axis: [],
      observations: enoughTrend ? [] : ['base insuficiente para avaliar consistência'],
    },
    history_flags: [],
    seal: { eligible, reason: sealReason, blocking_flags: [] },
    recommendation: awaitingReview
      ? 'Aguardar a decisão da vistoria em revisão antes de emitir novo Selo.'
      : enoughEligibility
        ? 'Ativo avaliado; manter acompanhamento preventivo.'
        : 'Aguardar 2ª vistoria para base de consistência.',
    awaiting_review: awaitingReview,
    ai_confidence: Number((0.7 + (enoughTrend ? 0.1 : 0)).toFixed(2)),
    needs_human_review: awaitingReview || assetScore >= 70,
  }

  const text = JSON.stringify(verdict)
  return { raw: verdict, text, finishReason, model: input.model ?? DEFAULT_PROFILE_MODEL, modelVersion: null, mock: true }
}

// ---------------------------------------------------------------------------
// Provider REAL
// ---------------------------------------------------------------------------

export class RealGeminiProvider implements GeminiProvider {
  readonly mock = false
  private readonly ai: GoogleGenAI

  constructor(apiKey: string) {
    // Gemini Developer API (chave de API). Vertex southamerica-east1 (LGPD) é decisão de
    // infra/F4 — pode ser plugado aqui trocando as opções do GoogleGenAI.
    this.ai = new GoogleGenAI({ apiKey, vertexai: false })
  }

  async analyzeVistoria(input: VistoriaAnalysisInput): Promise<VistoriaAnalysisResult> {
    const model = input.model ?? DEFAULT_MODEL
    // Fotos INLINE (base64) quando disponíveis (dev sem S3/CloudFront alcançável pelo
    // Gemini). Sem `data`, cai no `createPartFromUri` (S3/gs:// real — F4).
    const photoParts = input.photos.map((p) =>
      p.data
        ? { inlineData: { data: p.data, mimeType: p.mimeType } }
        : createPartFromUri(p.uri, p.mimeType),
    )
    const response = await this.ai.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [{ text: input.prompt.user }, ...photoParts],
        },
      ],
      config: {
        systemInstruction: input.prompt.system,
        responseMimeType: 'application/json',
        responseSchema: FORMAT_B_JSON_SCHEMA,
        temperature: input.generationConfig?.temperature ?? GENERATION_CONFIG.temperature,
        topP: input.generationConfig?.topP ?? GENERATION_CONFIG.topP,
        seed: input.generationConfig?.seed ?? GENERATION_CONFIG.seed,
      },
    })

    const text = textFromResponse(response)
    return {
      raw: parseJsonText(text),
      text,
      finishReason: mapFinishReason(response.candidates?.[0]?.finishReason),
      model,
      modelVersion: response.modelVersion ?? null,
      mock: false,
    }
  }

  async analyzePerfil(input: PerfilAnalysisInput): Promise<PerfilAnalysisResult> {
    const model = input.model ?? DEFAULT_PROFILE_MODEL
    const response = await this.ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: input.prompt.user }] }],
      config: {
        systemInstruction: input.prompt.system,
        responseMimeType: 'application/json',
        responseSchema: PROFILE_JSON_SCHEMA,
        temperature: input.generationConfig?.temperature ?? PROFILE_GENERATION_CONFIG.temperature,
        topP: input.generationConfig?.topP ?? PROFILE_GENERATION_CONFIG.topP,
        seed: input.generationConfig?.seed ?? PROFILE_GENERATION_CONFIG.seed,
        // Perfil usa thinking LOW (gemini-perfil-v1.md §1).
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    })

    const text = textFromResponse(response)
    return {
      raw: parseJsonText(text),
      text,
      finishReason: mapFinishReason(response.candidates?.[0]?.finishReason),
      model,
      modelVersion: response.modelVersion ?? null,
      mock: false,
    }
  }
}

// ---------------------------------------------------------------------------
// Provider MOCK — determinístico, sem rede, sem GEMINI_API_KEY.
// ---------------------------------------------------------------------------

export class MockGeminiProvider implements GeminiProvider {
  readonly mock = true

  async analyzeVistoria(input: VistoriaAnalysisInput): Promise<VistoriaAnalysisResult> {
    const scenario = input.mockScenario ?? detectMockScenario(input.promptInput)
    return mockVistoriaResult(scenario, input)
  }

  async analyzePerfil(input: PerfilAnalysisInput): Promise<PerfilAnalysisResult> {
    return mockPerfilResult(input)
  }
}

// ---------------------------------------------------------------------------
// Factory + singleton (lê env em runtime; nunca hardcode de segredo)
// ---------------------------------------------------------------------------

let cachedProvider: GeminiProvider | null = null

/**
 * Cria o provider lendo `GEMINI_API_KEY` do ambiente. O modo live dev/sandbox é
 * OPT-IN via `MOTOR_LIVE_MODE=1` (P0.6): sem a flag, mesmo com chave setada, o default
 * é o mock determinístico — demo sem rede e sem custo. `apiKey` explícito tem
 * precedência (testes/injeção do RealGeminiProvider direto).
 */
export function createGeminiProvider(apiKey?: string): GeminiProvider {
  if (apiKey) return new RealGeminiProvider(apiKey)
  const key = process.env.GEMINI_API_KEY
  if (isLiveModeEnabled() && key && key.length > 0) return new RealGeminiProvider(key)
  return new MockGeminiProvider()
}

/** Singleton lazy — usa a chave do ambiente no primeiro acesso. */
export function getMotorProvider(): GeminiProvider {
  cachedProvider ??= createGeminiProvider()
  return cachedProvider
}

/** Utilitário exposto para testes resetarem o singleton. */
export function resetMotorProvider(): void {
  cachedProvider = null
}
