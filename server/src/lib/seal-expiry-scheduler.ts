/**
 * seal-expiry-scheduler.ts — scheduler in-process do job de expiração de selos (S2).
 *
 * Decisão do dono (Q-3): a expiração roda DENTRO do processo do server — sem Task
 * Scheduler do Windows e sem GitHub Action. O runner CLI (`src/jobs/expireSeals.ts`)
 * continua existindo para execução manual dev/sandbox e não foi alterado.
 *
 * Env vars (todas desligadas/neutras por default):
 * - `SEAL_EXPIRY_SCHEDULER_ENABLED=1|true`         → liga o scheduler. Default: desligado.
 * - `SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION=1|true` → exigido ADICIONALMENTE quando
 *   `NODE_ENV=production`. O job CLI aborta em produção; o scheduler segue a mesma
 *   postura e só roda em prod com override explícito do operador.
 * - `SEAL_EXPIRY_INTERVAL_MINUTES=<int>`            → intervalo entre ciclos. Default: 60.
 *
 * Postura de execução:
 * - Desligado por default em qualquer ambiente (gate off).
 * - Não liga em produção sem o gate explícito de produção.
 * - Erro em um ciclo é logado e o próximo intervalo continua (nunca derruba o processo).
 * - Nunca dispara dois ciclos em paralelo (um tick com ciclo em voo é ignorado).
 * - O timer é `unref()` para não segurar o processo; `stop()` limpa o timer.
 */

import {
  isSealExpirySchedulerEnabled,
  isSealExpirySchedulerProductionAllowed,
  resolveSealExpiryIntervalMinutes,
  runSealExpiryJobOracle,
  type SealExpiryJobResult,
} from './seal-expiry'

export interface SealExpirySchedulerOptions {
  /** Intervalo em minutos; default vem de SEAL_EXPIRY_INTERVAL_MINUTES (ou 60). */
  intervalMinutes?: number
  /** Job a executar; default `runSealExpiryJobOracle` (injetável em teste). */
  runJob?: () => Promise<SealExpiryJobResult>
  /** Ambiente para o gate; default `process.env` (injetável em teste). */
  env?: NodeJS.ProcessEnv
  /** Setter de intervalo; default `setInterval` (injetável em teste). */
  scheduleInterval?: (callback: () => void, intervalMs: number) => NodeJS.Timeout
  /** Limpador de intervalo; default `clearInterval` (injetável em teste). */
  clearScheduledInterval?: (handle: NodeJS.Timeout) => void
}

let timer: NodeJS.Timeout | null = null
let clearTimer: (handle: NodeJS.Timeout) => void = (handle) => clearInterval(handle)
let cycleInFlight = false

/**
 * Liga o scheduler. Retorna `true` quando um timer foi de fato criado.
 * Idempotente: com o scheduler já ligado, não cria um segundo timer.
 */
export function startSealExpiryScheduler(options: SealExpirySchedulerOptions = {}): boolean {
  const env = options.env ?? process.env

  if (timer) return false

  if (!isSealExpirySchedulerEnabled(env)) {
    console.log('[seal-expiry-scheduler] desligado (SEAL_EXPIRY_SCHEDULER_ENABLED não ativo)')
    return false
  }

  if (env.NODE_ENV === 'production' && !isSealExpirySchedulerProductionAllowed(env)) {
    console.warn(
      '[seal-expiry-scheduler] não liga em produção sem SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION=1/true',
    )
    return false
  }

  const intervalMinutes = options.intervalMinutes ?? resolveSealExpiryIntervalMinutes(env)
  const intervalMs = Math.max(1, intervalMinutes) * 60_000
  const runJob = options.runJob ?? runSealExpiryJobOracle
  const schedule =
    options.scheduleInterval ?? ((callback: () => void, ms: number) => setInterval(callback, ms) as NodeJS.Timeout)
  clearTimer = options.clearScheduledInterval ?? ((handle) => clearInterval(handle))

  const tick = async (): Promise<void> => {
    if (cycleInFlight) {
      console.warn('[seal-expiry-scheduler] ciclo anterior ainda em execução — tick ignorado')
      return
    }
    cycleInFlight = true
    try {
      const result = await runJob()
      console.log(`[seal-expiry-scheduler] ciclo ok: ${result.expiredCount} selo(s) expirado(s)`)
    } catch (err) {
      console.error('[seal-expiry-scheduler] ciclo falhou (segue no próximo intervalo):', err)
    } finally {
      cycleInFlight = false
    }
  }

  timer = schedule(() => {
    void tick()
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()

  console.log(`[seal-expiry-scheduler] ligado (intervalo=${intervalMinutes}min)`)
  return true
}

/** Desliga o scheduler e limpa o timer. Retorna `true` se havia timer para limpar. */
export function stopSealExpiryScheduler(): boolean {
  if (!timer) return false
  clearTimer(timer)
  timer = null
  cycleInFlight = false
  return true
}

/** Estado atual do scheduler (diagnóstico/teste). */
export function isSealExpirySchedulerRunning(): boolean {
  return timer !== null
}
