/**
 * motor_config — defaults do gate F1 (contracts-canonicos.md §7) e constantes do motor.
 *
 * Fronteira do guardião: este módulo NUNCA compõe pesos nem decide score — quem decide é o
 * Gemini. Aqui vivem apenas os defaults config-driven do gate de revisão/eligibilidade
 * (WINDOW_N, WINDOW_DAYS, MIN_FOR_*, AI_CONFIDENCE_REVIEW_THRESHOLD), as faixas de
 * classificação e os parâmetros de geração (P3/C5) que vão para o snapshot (config_hash).
 */

import { createHash } from 'node:crypto'

import type { Classification } from '../types/contracts'

// ---------------------------------------------------------------------------
// §7 — Gate F1 (aprovado pelo dono em 2026-08-18, congelado para o F2)
// ---------------------------------------------------------------------------

/** WINDOW_N — quantas vistorias entram na janela do perfil. */
export const WINDOW_N = 5
/** WINDOW_DAYS — horizonte da janela (12 meses, alinhado ao valid_until do Selo = occurred_at + 12m). */
export const WINDOW_DAYS = 365
/** MIN_FOR_TREND — tendência exige ≥ 2 pontos comparáveis. */
export const MIN_FOR_TREND = 2
/** MIN_FOR_ELIGIBILITY — mínimo de vistorias para candidatar-se ao 1º Selo. */
export const MIN_FOR_ELIGIBILITY = 2
/** AI_CONFIDENCE_REVIEW_THRESHOLD — ai_confidence < 0,60 ⇒ needs_human_review=true (C7, config-driven). */
export const AI_CONFIDENCE_REVIEW_THRESHOLD = 0.6

// ---------------------------------------------------------------------------
// Faixas de classificação do riskScore (rubric-vistoria.md §4.1) — 49 pertence a BAIXO.
// ---------------------------------------------------------------------------

export const CLASSIFICATION_RANGES = {
  BAIXO: [0, 49],
  MODERADO: [50, 69],
  ALTO: [70, 84],
  CRITICO: [85, 100],
} as const

/** Modelo default da vistoria (free/dev). Produção LGPD usa Vertex southamerica-east1. */
export const DEFAULT_MODEL = 'gemini-2.5-flash'
/** Modelo default do perfil (mesma constante do estágio 1; prod: gemini-3.7-flash). */
export const DEFAULT_PROFILE_MODEL = 'gemini-2.5-flash'

/**
 * generation_config da vistoria (P3/C5) — temperatura 0 para determinismo/auditoria,
 * topP 1, seed fixo 0. Vai para `gemini_analyses.generation_config` / snapshot.
 */
export const GENERATION_CONFIG = { temperature: 0, topP: 1, seed: 0 } as const

/** Parâmetros do perfil (gemini-perfil-v1.md §1): temperature 0.2 (ponto único do perfil). */
export const PROFILE_GENERATION_CONFIG = { temperature: 0.2, topP: 1, seed: 0 } as const

/** Versões carregadas pela vistoria/perfil (C10) — rubric_version é semver; prompt_version é slug. */
export const MOTOR_VERSIONS = {
  rubricVersion: '1.0.0',
  promptVersion: 'vistoria-v1',
  schemaVersion: 'format-b.1',
  profileVersion: 'perfil-v1',
} as const

// ---------------------------------------------------------------------------
// Modo LIVE dev/sandbox (P0.6) — custo controlado do Gemini real
//
// O Gemini é decision maker (ADR-0001); cada chamada REAL (`GEMINI_API_KEY`
// presente + `MOTOR_LIVE_MODE=1`) consome cota/pagamento. A política está em
// `contracts-canonicos.md` §8; estas constantes são o registro técnico no motor.
// ---------------------------------------------------------------------------

/** Env que habilita o provider REAL no dev/sandbox (além da `GEMINI_API_KEY`). */
export const LIVE_MODE_ENV = 'MOTOR_LIVE_MODE'

/** Teto de vistorias por execução no modo live dev/sandbox (decisão do dono 2026-08-24: ≤5). */
export const LIVE_MODE_CAP_INSPECTIONS = 5

/** Resultado live NUNCA vira golden test — o mock determinístico é a fonte dos testes (P0.6). */
export const LIVE_MODE_GOLDEN_TEST_FORBIDDEN = true

export interface LiveCallEstimate {
  inspections: number
  profiles: number
  total: number
}

/**
 * Estimativa de chamadas live por execução (contracts-canonicos §8): 1 vistoria =
 * 1 chamada (estágio 1) + 1 chamada de perfil (estágio 2) quando o snapshot fecha —
 * o teto por execução cobre o somatório.
 */
export function estimateLiveCalls(inspections: number, withProfile = true): LiveCallEstimate {
  return { inspections, profiles: withProfile ? inspections : 0, total: withProfile ? inspections * 2 : inspections }
}

/** `true` quando `MOTOR_LIVE_MODE` está ligado (1/true). Sem a flag, demo determinístico. */
export function isLiveModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env[LIVE_MODE_ENV]
  return v === '1' || v === 'true' || v === 'TRUE'
}

export interface LiveRunGuardInput {
  /** Nº de vistorias que a execução vai processar. */
  inspections: number
  /** Inclui a chamada de perfil por snapshot fechado (default true). */
  withProfile?: boolean
  /** Confirmação explícita de que o usuário aceitou a estimativa (CLI `--confirm`). */
  confirm?: boolean
}

/** Erro de guarda do modo live (teto/estimativa/confirmação) — aborta a execução de propósito. */
export class LiveRunForbiddenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveRunForbiddenError'
  }
}

/**
 * Guarda do modo live dev/sandbox: aborta a execução fora das regras de custo.
 * Ordem de veto: sem `confirm` → mensagem da estimativa; sem `GEMINI_API_KEY` →
 * key obrigatória; sem `MOTOR_LIVE_MODE` → demo determinístico; acima do teto →
 * volume a revisar. NUNCA executa em modo demo.
 */
export function assertLiveRunAllowed(input: LiveRunGuardInput, env: NodeJS.ProcessEnv = process.env): void {
  const est = estimateLiveCalls(input.inspections, input.withProfile !== false)
  const scope = `modo live dev/sandbox (${LIVE_MODE_ENV}=1)`
  if (!input.confirm) {
    throw new LiveRunForbiddenError(
      `[live] estimativa: ${est.inspections} vistoria(s) + ${est.profiles} perfil(is) ≈ ${est.total} chamada(s). Confirme com --confirm antes de executar.`,
    )
  }
  if (!env.GEMINI_API_KEY) {
    throw new LiveRunForbiddenError(`[live] GEMINI_API_KEY é obrigatória para ${scope}.`)
  }
  if (!isLiveModeEnabled(env)) {
    throw new LiveRunForbiddenError(
      `[live] ${scope} exige a flag além da chave. Sem a flag, o mock determinístico é o default (custo zero, sem rede).`,
    )
  }
  if (est.inspections > LIVE_MODE_CAP_INSPECTIONS) {
    throw new LiveRunForbiddenError(
      `[live] teto de ${LIVE_MODE_CAP_INSPECTIONS} vistorias por execução excedido (${est.inspections}). Reveja o volume antes de rodar.`,
    )
  }
}

// ---------------------------------------------------------------------------
// Config agregada + hash
// ---------------------------------------------------------------------------

export const MOTOR_CONFIG = {
  window: {
    n: WINDOW_N,
    days: WINDOW_DAYS,
    minForTrend: MIN_FOR_TREND,
    minForEligibility: MIN_FOR_ELIGIBILITY,
  },
  ai: {
    confidenceReviewThreshold: AI_CONFIDENCE_REVIEW_THRESHOLD,
  },
  model: {
    id: DEFAULT_MODEL,
    profileId: DEFAULT_PROFILE_MODEL,
  },
  generationConfig: GENERATION_CONFIG,
  profileGenerationConfig: PROFILE_GENERATION_CONFIG,
  versions: MOTOR_VERSIONS,
} as const

export type MotorConfig = typeof MOTOR_CONFIG

/**
 * `config_hash` (C5) — sha256 do motor_config (janela, limiares, modelo, versões).
 * Persistido em `score_snapshots.config_hash` e `equipment_profiles.config_hash`.
 */
export function configHash(config: MotorConfig = MOTOR_CONFIG): string {
  const canonical = JSON.stringify({
    window: config.window,
    ai: config.ai,
    model: { id: config.model.id, profileId: config.model.profileId },
    versions: config.versions,
  })
  return createHash('sha256').update(canonical).digest('hex')
}

/**
 * Mapeia riskScore → classificação (faixas config-driven, 49 ∈ BAIXO).
 * Usado pelo guardião para validar a consistência score↔classificação (fato binário).
 */
export function classifyScore(score: number): Classification {
  if (score >= CLASSIFICATION_RANGES.CRITICO[0]) return 'CRITICO'
  if (score >= CLASSIFICATION_RANGES.ALTO[0]) return 'ALTO'
  if (score >= CLASSIFICATION_RANGES.MODERADO[0]) return 'MODERADO'
  return 'BAIXO'
}

/** Hash auxiliar (sha256 hex) — prompt_hash, recompute_key, row_hash. */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}
