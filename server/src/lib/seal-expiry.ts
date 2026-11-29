/**
 * seal-expiry.ts — política de expiração de selos + job Oracle (S9 / F2).
 *
 * `isSealExpired` vivia em `seal-service.ts` (módulo Postgres, removido no corte S9).
 * É puro (sem banco) e sustenta o job de expiração dev/sandbox: transiciona selos
 * ACTIVE → EXPIRED cujo `valid_until` já passou, desativa o QR ativo e limpa o
 * espelho do equipamento. Semântica idêntica ao `runSealExpiryJob` Postgres.
 */

import { OracleAppReader } from './oracle-app-reader'
import { OracleAppStore } from './oracle-app-store'

/**
 * Predicado de expiração por data (testável sem banco). Um selo expira quando
 * `valid_until` já passou (≤ now). Limite exato (valid_until == now) conta como
 * expirado: no instante do vencimento o selo deixa de ser vigente.
 */
export function isSealExpired(validUntil: Date, now: Date = new Date()): boolean {
  return validUntil.getTime() <= now.getTime()
}

// ---------------------------------------------------------------------------
// Aviso de vencimento (S2b) — SINAL DE ESTADO do selo, NUNCA score
// ---------------------------------------------------------------------------

/**
 * Estado do aviso de vencimento. É um sinal de ESTADO do certificado — não
 * alimenta o motor, não passa pelo guardião e não entra em cálculo de risco.
 * `null` = nenhum aviso.
 */
export type SealExpiryWarning = 'EXPIRING_30D' | 'EXPIRING_60D'

export const SEAL_EXPIRY_WARNING_DAYS_30 = 30
export const SEAL_EXPIRY_WARNING_DAYS_60 = 60

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Resolve o aviso de vencimento a partir do `validUntil` do selo.
 *
 * Precedência e bordas explícitas:
 * - faltando ≤ 30 dias (exatamente 30 inclusive) → `EXPIRING_30D`;
 * - faltando ≤ 60 dias (exatamente 60 inclusive) → `EXPIRING_60D`;
 * - 30 tem precedência sobre 60 (12 dias → `EXPIRING_30D`, não `EXPIRING_60D`);
 * - já vencido NÃO é "vencendo" — expirado é outro estado (S2): devolve `null`;
 * - sem data → `null`.
 */
export function resolveSealExpiryWarning(
  validUntil: Date | null | undefined,
  now: Date = new Date(),
): SealExpiryWarning | null {
  if (!validUntil || isSealExpired(validUntil, now)) return null
  const daysUntilExpiry = (validUntil.getTime() - now.getTime()) / MS_PER_DAY
  if (daysUntilExpiry <= SEAL_EXPIRY_WARNING_DAYS_30) return 'EXPIRING_30D'
  if (daysUntilExpiry <= SEAL_EXPIRY_WARNING_DAYS_60) return 'EXPIRING_60D'
  return null
}

// ---------------------------------------------------------------------------
// Scheduler in-process (S2) — helpers de ambiente
// ---------------------------------------------------------------------------

/** Gate explícito do scheduler in-process de expiração. Desligado por default. */
export const SEAL_EXPIRY_SCHEDULER_ENABLED_ENV = 'SEAL_EXPIRY_SCHEDULER_ENABLED'
/** Gate extra exigido para ligar o scheduler em NODE_ENV=production (o job CLI aborta em prod). */
export const SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION_ENV = 'SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION'
/** Intervalo entre ciclos do scheduler, em minutos. Default: 60. */
export const SEAL_EXPIRY_INTERVAL_MINUTES_ENV = 'SEAL_EXPIRY_INTERVAL_MINUTES'
export const DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES = 60

/** Só '1'/'true' (case-insensitive) contam como ligado — qualquer outro valor é desligado. */
function envFlag(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

/** O scheduler in-process só liga com gate explícito (default: desligado em qualquer ambiente). */
export function isSealExpirySchedulerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return envFlag(env[SEAL_EXPIRY_SCHEDULER_ENABLED_ENV])
}

/** Em produção o gate extra é obrigatório — mesma postura de aborto do job CLI. */
export function isSealExpirySchedulerProductionAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return envFlag(env[SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION_ENV])
}

/** Intervalo do scheduler em minutos; default quando ausente/inválido (≤ 0 ou não numérico). */
export function resolveSealExpiryIntervalMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const minutes = Number(env[SEAL_EXPIRY_INTERVAL_MINUTES_ENV])
  return Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES
}

export interface SealExpiryJobResult {
  /** Quantos selos transicionaram ACTIVE → EXPIRED neste run. */
  expiredCount: number
  /** IDs dos selos efetivamente expirados. */
  expiredSealIds: string[]
}

/**
 * Dependências injetáveis do job (default = Oracle real). Existe apenas para
 * teste unitário da idempotência sem banco; o caminho de produção segue idêntico.
 */
export interface SealExpiryJobDeps {
  now?: Date
  listActiveSeals?: () => Promise<Array<{ id: string; validUntil: Date | null }>>
  expireSeal?: (id: string, at: Date) => Promise<boolean>
}

/**
 * Job de expiração Oracle: percorre selos ACTIVE e transiciona para EXPIRED aqueles
 * cujo `valid_until` já passou (C4/D2). Transição por selo com `store.expireSeal`
 * (FR_SEALS + FR_QR_TOKENS + espelho FR_EQUIPMENT). Idempotente — pode rodar
 * repetidamente; selos com valid_until futuro permanecem ACTIVE. Selos fora de
 * ACTIVE nunca aparecem no reader, logo EXPIRED/SUPERSEDED não são tocados.
 *
 * O parâmetro opcional `deps` não altera o contrato público (a chamada sem
 * argumentos continua sendo o caminho de produção Oracle First).
 */
export async function runSealExpiryJobOracle(deps: SealExpiryJobDeps = {}): Promise<SealExpiryJobResult> {
  const reader = new OracleAppReader()
  const store = new OracleAppStore()
  const now = deps.now ?? new Date()

  const listActiveSeals = deps.listActiveSeals ?? (() => reader.listActiveSeals())
  const expireSeal =
    deps.expireSeal ?? ((id: string, at: Date) => store.withTransaction((tx) => store.expireSeal(tx, { id, at })))

  const activeSeals = await listActiveSeals()
  const expiredSealIds: string[] = []
  for (const seal of activeSeals) {
    if (!seal.validUntil || !isSealExpired(seal.validUntil, now)) continue
    const applied = await expireSeal(seal.id, now)
    if (applied) expiredSealIds.push(seal.id)
  }

  return { expiredCount: expiredSealIds.length, expiredSealIds }
}