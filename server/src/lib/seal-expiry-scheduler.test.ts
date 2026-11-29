/**
 * seal-expiry-scheduler.test.ts — scheduler in-process (S2) + idempotência do job.
 *
 * Cobre: gate desligado por default, guarda de produção, resolução de intervalo,
 * ausência de ciclos concorrentes, erro de ciclo que não derruba o processo,
 * `unref()`/`stop()` e a idempotência do job (ACTIVE vencido → EXPIRED; rerun sem
 * transição duplicada; EXPIRED/SUPERSEDED intocados). Unit-only, sem banco.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES,
  resolveSealExpiryIntervalMinutes,
  runSealExpiryJobOracle,
  type SealExpiryJobResult,
} from './seal-expiry'
import {
  isSealExpirySchedulerRunning,
  startSealExpiryScheduler,
  stopSealExpiryScheduler,
} from './seal-expiry-scheduler'

const ENABLED = { SEAL_EXPIRY_SCHEDULER_ENABLED: 'true' }

function fakeHandle() {
  const unref = vi.fn()
  return { handle: { unref } as unknown as NodeJS.Timeout, unref }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  stopSealExpiryScheduler()
  vi.restoreAllMocks()
})

describe('seal-expiry-scheduler — gate de ambiente', () => {
  it('fica desligado por default (sem gate explícito)', () => {
    const scheduleInterval = vi.fn()
    const started = startSealExpiryScheduler({ env: {}, scheduleInterval })
    expect(started).toBe(false)
    expect(scheduleInterval).not.toHaveBeenCalled()
    expect(isSealExpirySchedulerRunning()).toBe(false)
  })

  it('só liga com env explícito ativo (1/true)', () => {
    const started = startSealExpiryScheduler({
      env: ENABLED,
      scheduleInterval: () => fakeHandle().handle,
      clearScheduledInterval: () => {},
    })
    expect(started).toBe(true)
    expect(isSealExpirySchedulerRunning()).toBe(true)
  })

  it('não liga em produção sem o gate explícito de produção', () => {
    const scheduleInterval = vi.fn()
    const started = startSealExpiryScheduler({
      env: { NODE_ENV: 'production', SEAL_EXPIRY_SCHEDULER_ENABLED: 'true' },
      scheduleInterval,
    })
    expect(started).toBe(false)
    expect(scheduleInterval).not.toHaveBeenCalled()
  })

  it('liga em produção apenas com SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION=1/true', () => {
    const started = startSealExpiryScheduler({
      env: {
        NODE_ENV: 'production',
        SEAL_EXPIRY_SCHEDULER_ENABLED: 'true',
        SEAL_EXPIRY_SCHEDULER_ALLOW_PRODUCTION: 'true',
      },
      scheduleInterval: () => fakeHandle().handle,
      clearScheduledInterval: () => {},
    })
    expect(started).toBe(true)
  })

  it('resolução de intervalo: default 60, válido respeitado, inválido cai no default', () => {
    expect(resolveSealExpiryIntervalMinutes({})).toBe(DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES)
    expect(resolveSealExpiryIntervalMinutes({ SEAL_EXPIRY_INTERVAL_MINUTES: '15' })).toBe(15)
    expect(resolveSealExpiryIntervalMinutes({ SEAL_EXPIRY_INTERVAL_MINUTES: '0' })).toBe(
      DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES,
    )
    expect(resolveSealExpiryIntervalMinutes({ SEAL_EXPIRY_INTERVAL_MINUTES: 'abc' })).toBe(
      DEFAULT_SEAL_EXPIRY_INTERVAL_MINUTES,
    )
  })
})

describe('seal-expiry-scheduler — execução', () => {
  it('chama unref() no timer e stop() limpa o timer', () => {
    const { handle, unref } = fakeHandle()
    const clearScheduledInterval = vi.fn()

    const started = startSealExpiryScheduler({
      env: ENABLED,
      scheduleInterval: () => handle,
      clearScheduledInterval,
    })
    expect(started).toBe(true)
    expect(unref).toHaveBeenCalledTimes(1)

    const stopped = stopSealExpiryScheduler()
    expect(stopped).toBe(true)
    expect(clearScheduledInterval).toHaveBeenCalledWith(handle)
    expect(isSealExpirySchedulerRunning()).toBe(false)
    expect(stopSealExpiryScheduler()).toBe(false)
  })

  it('não dispara ciclos concorrentes (tick ignorado com ciclo em voo)', async () => {
    const gate = deferred<SealExpiryJobResult>()
    const runJob = vi.fn(() => gate.promise)
    let tick: (() => void) | null = null

    startSealExpiryScheduler({
      env: ENABLED,
      intervalMinutes: 5,
      runJob,
      scheduleInterval: (callback) => {
        tick = callback
        return fakeHandle().handle
      },
      clearScheduledInterval: () => {},
    })

    tick!()
    tick!()
    expect(runJob).toHaveBeenCalledTimes(1)

    gate.resolve({ expiredCount: 0, expiredSealIds: [] })
    await gate.promise
    await flush()

    tick!()
    expect(runJob).toHaveBeenCalledTimes(2)
  })

  it('erro de ciclo não derruba o processo e o próximo tick segue', async () => {
    const runJob = vi
      .fn<() => Promise<SealExpiryJobResult>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ expiredCount: 0, expiredSealIds: [] })
    let tick: (() => void) | null = null

    startSealExpiryScheduler({
      env: ENABLED,
      runJob,
      scheduleInterval: (callback) => {
        tick = callback
        return fakeHandle().handle
      },
      clearScheduledInterval: () => {},
    })

    tick!()
    await flush()
    expect(runJob).toHaveBeenCalledTimes(1)

    tick!()
    await flush()
    expect(runJob).toHaveBeenCalledTimes(2)
  })
})

describe('runSealExpiryJobOracle — idempotência (S2)', () => {
  type SealStatus = 'ACTIVE' | 'EXPIRED' | 'SUPERSEDED'
  interface FakeSeal {
    id: string
    status: SealStatus
    validUntil: Date | null
  }

  function makeFakeJob(seals: FakeSeal[]) {
    const transitions: string[] = []
    return {
      seals,
      transitions,
      listActiveSeals: async () =>
        seals
          .filter((seal) => seal.status === 'ACTIVE')
          .map((seal) => ({ id: seal.id, validUntil: seal.validUntil })),
      expireSeal: async (id: string, _at: Date) => {
        const seal = seals.find((entry) => entry.id === id)
        if (!seal || seal.status !== 'ACTIVE') return false
        seal.status = 'EXPIRED'
        transitions.push(id)
        return true
      },
    }
  }

  it('ACTIVE vencido → EXPIRED; rerun não duplica; EXPIRED/SUPERSEDED intocados', async () => {
    const past = new Date('2020-01-01T00:00:00Z')
    const future = new Date('2999-01-01T00:00:00Z')
    const seals: FakeSeal[] = [
      { id: 'active-vencido', status: 'ACTIVE', validUntil: past },
      { id: 'active-futuro', status: 'ACTIVE', validUntil: future },
      { id: 'ja-expirado', status: 'EXPIRED', validUntil: past },
      { id: 'superseded', status: 'SUPERSEDED', validUntil: past },
      { id: 'ativo-sem-data', status: 'ACTIVE', validUntil: null },
    ]
    const fake = makeFakeJob(seals)
    const deps = {
      now: new Date('2026-01-01T00:00:00Z'),
      listActiveSeals: fake.listActiveSeals,
      expireSeal: fake.expireSeal,
    }

    const first = await runSealExpiryJobOracle(deps)
    expect(first).toEqual({ expiredCount: 1, expiredSealIds: ['active-vencido'] })

    const second = await runSealExpiryJobOracle(deps)
    expect(second).toEqual({ expiredCount: 0, expiredSealIds: [] })
    expect(fake.transitions).toEqual(['active-vencido'])

    expect(seals.find((seal) => seal.id === 'active-vencido')!.status).toBe('EXPIRED')
    expect(seals.find((seal) => seal.id === 'active-futuro')!.status).toBe('ACTIVE')
    expect(seals.find((seal) => seal.id === 'ja-expirado')!.status).toBe('EXPIRED')
    expect(seals.find((seal) => seal.id === 'superseded')!.status).toBe('SUPERSEDED')
    expect(seals.find((seal) => seal.id === 'ativo-sem-data')!.status).toBe('ACTIVE')
  })
})
