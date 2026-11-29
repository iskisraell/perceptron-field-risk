/**
 * evidenceQueue.test.ts — fila in-process de evidências (S6).
 *
 * Determinístico: o agendador é injetado (microtask) e o processador é um spy; sem
 * banco, sem rede e sem timers reais.
 */

import { describe, expect, it } from 'vitest'

import { InMemoryEvidenceQueue, isEvidenceWorkerEnabled } from './evidenceQueue'

/** Agendador determinístico por microtask (não depende de setImmediate/timers). */
function scheduleMicrotask(callback: () => void): NodeJS.Immediate {
  queueMicrotask(callback)
  return { unref: () => undefined } as unknown as NodeJS.Immediate
}

function flushMicrotasks(): Promise<void> {
  return Promise.resolve().then(() => Promise.resolve())
}

describe('isEvidenceWorkerEnabled', () => {
  it('aceita 1/true/yes e rejeita o resto', () => {
    expect(isEvidenceWorkerEnabled({ EVIDENCE_WORKER_ENABLED: '1' })).toBe(true)
    expect(isEvidenceWorkerEnabled({ EVIDENCE_WORKER_ENABLED: 'TRUE' })).toBe(true)
    expect(isEvidenceWorkerEnabled({ EVIDENCE_WORKER_ENABLED: 'yes' })).toBe(true)
    expect(isEvidenceWorkerEnabled({ EVIDENCE_WORKER_ENABLED: '0' })).toBe(false)
    expect(isEvidenceWorkerEnabled({})).toBe(false)
  })
})

describe('InMemoryEvidenceQueue', () => {
  it('desligada: enqueue é no-op e nada é processado', async () => {
    const processed: string[] = []
    const queue = new InMemoryEvidenceQueue({
      enabled: false,
      process: async (id) => void processed.push(id),
      schedule: scheduleMicrotask,
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    await flushMicrotasks()
    expect(processed).toEqual([])
    expect(queue.status().enabled).toBe(false)
    expect(queue.status().pending).toBe(0)
  })

  it('ligada: enfileira e o worker marca processado', async () => {
    const processed: string[] = []
    let resolveDone: () => void = () => undefined
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      schedule: scheduleMicrotask,
      process: async (id) => {
        processed.push(id)
        resolveDone()
      },
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    await done
    await flushMicrotasks()
    expect(processed).toEqual(['e1'])
    expect(queue.status()).toMatchObject({ running: true, pending: 0, processed: 1, failed: 0 })
    queue.stop()
  })

  it('deduplica o mesmo id', async () => {
    let calls = 0
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      schedule: scheduleMicrotask,
      process: async () => void (calls += 1),
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    queue.enqueue({ id: 'e1' })
    await flushMicrotasks()
    expect(calls).toBe(1)
    queue.stop()
  })

  it('retenta até maxAttempts e então conta falha definitiva', async () => {
    let calls = 0
    let resolveError: (id: string) => void = () => undefined
    const failed = new Promise<string>((resolve) => {
      resolveError = resolve
    })
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      maxAttempts: 2,
      schedule: scheduleMicrotask,
      process: async () => {
        calls += 1
        throw new Error('boom')
      },
      onError: (id) => resolveError(id),
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    expect(await failed).toBe('e1')
    expect(calls).toBe(2)
    expect(queue.status()).toMatchObject({ pending: 0, processed: 0, failed: 1 })
    queue.stop()
  })

  it('chama onFailure (persistência de FAILED) depois do onError na falha definitiva', async () => {
    const events: string[] = []
    let resolveFailed: (id: string) => void = () => undefined
    const failed = new Promise<string>((resolve) => {
      resolveFailed = resolve
    })
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      maxAttempts: 2,
      schedule: scheduleMicrotask,
      process: async () => {
        throw new Error('boom')
      },
      onError: () => events.push('error'),
      onFailure: async (id) => {
        events.push('failure')
        resolveFailed(id)
      },
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    expect(await failed).toBe('e1')
    expect(events).toEqual(['error', 'failure'])
    expect(queue.status()).toMatchObject({ pending: 0, processed: 0, failed: 1 })
    queue.stop()
  })

  it('erro do onFailure não derruba o loop da fila', async () => {
    let resolveFailed: (id: string) => void = () => undefined
    const failed = new Promise<string>((resolve) => {
      resolveFailed = resolve
    })
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      maxAttempts: 1,
      schedule: scheduleMicrotask,
      process: async () => {
        throw new Error('boom')
      },
      onFailure: async () => {
        resolveFailed('called')
        throw new Error('persistência indisponível')
      },
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    expect(await failed).toBe('called')
    await flushMicrotasks()
    expect(queue.status()).toMatchObject({ failed: 1 })
    queue.stop()
  })

  it('recupera após falha transitória', async () => {
    let calls = 0
    let resolveDone: () => void = () => undefined
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      maxAttempts: 3,
      schedule: scheduleMicrotask,
      process: async () => {
        calls += 1
        if (calls < 3) throw new Error('transitório')
        resolveDone()
      },
    })
    queue.start()
    queue.enqueue({ id: 'e1' })
    await done
    await flushMicrotasks()
    expect(calls).toBe(3)
    expect(queue.status()).toMatchObject({ processed: 1, failed: 0 })
    queue.stop()
  })

  it('stop impede novo processamento', async () => {
    const processed: string[] = []
    const queue = new InMemoryEvidenceQueue({
      enabled: true,
      schedule: scheduleMicrotask,
      clearScheduled: () => undefined,
      process: async (id) => void processed.push(id),
    })
    queue.start()
    queue.stop()
    queue.enqueue({ id: 'e1' })
    await flushMicrotasks()
    expect(processed).toEqual([])
    expect(queue.status().running).toBe(false)
  })
})
