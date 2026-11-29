/**
 * evidenceQueue.ts — fila in-process de análise de evidências (S6).
 *
 * Interface `JobQueue` + implementação in-memory (loop `setImmediate` com retry),
 * gateada por `EVIDENCE_WORKER_ENABLED`. Segue o padrão do `seal-expiry-scheduler`:
 * escopo de processo, desligada por default, sem Redis/BullMQ nesta fase (F4 troca
 * por um adapter durável sem mudar as rotas).
 *
 * Fluxo: `POST /api/evidence/confirm` grava a evidência como QUEUED e, com o worker
 * ligado, enfileira o id — o worker marca DONE. Com o worker desligado, o confirm
 * segue no caminho síncrono (QUEUED→DONE) para não quebrar a demo/testes.
 *
 * Falha (S-C): esgotado `maxAttempts`, `onError` loga e `onFailure` persiste
 * STATUS='FAILED' + motivo (`ANALYSIS_FAILURE`), em vez de deixar a linha presa em QUEUED.
 */

import { OracleAppStore } from '../lib/oracle-app-store'

export interface EvidenceJob {
  id: string
  attempts: number
  enqueuedAt: number
}

export interface EvidenceQueueStatus {
  name: string
  driver: 'in-process'
  enabled: boolean
  running: boolean
  inFlight: boolean
  pending: number
  processed: number
  failed: number
}

export interface JobQueue {
  readonly enabled: boolean
  enqueue(job: { id: string }): void
  start(): void
  stop(): void
  status(): EvidenceQueueStatus
}

export interface EvidenceQueueOptions {
  process: (id: string) => Promise<void>
  enabled: boolean
  /** Tentativas por job antes de contabilizar falha. Default: 3. */
  maxAttempts?: number
  /** Agendador injetável (default `setImmediate`). */
  schedule?: (callback: () => void) => NodeJS.Immediate
  /** Limpador do agendamento (default `clearImmediate`). */
  clearScheduled?: (handle: NodeJS.Immediate) => void
  /** Callback de log a cada falha definitiva (default: `console.error`). */
  onError?: (id: string, error: unknown) => void
  /**
   * Callback de falha definitiva com efeito colateral: persiste o estado FAILED
   * (default: no-op). Roda depois de `onError`; pode ser assíncrono.
   */
  onFailure?: (id: string, error: unknown) => void | Promise<void>
}

/** Fila in-memory determinística: array + loop assíncrono com retry. */
export class InMemoryEvidenceQueue implements JobQueue {
  readonly enabled: boolean
  private readonly processJob: (id: string) => Promise<void>
  private readonly maxAttempts: number
  private readonly schedule: (callback: () => void) => NodeJS.Immediate
  private readonly clearScheduled: (handle: NodeJS.Immediate) => void
  private readonly onError: (id: string, error: unknown) => void
  private readonly onFailure: (id: string, error: unknown) => void | Promise<void>

  private readonly jobs: EvidenceJob[] = []
  private readonly seen = new Set<string>()
  private running = false
  private inFlight = false
  private scheduled: NodeJS.Immediate | null = null
  private processedCount = 0
  private failedCount = 0

  constructor(options: EvidenceQueueOptions) {
    this.enabled = options.enabled
    this.processJob = options.process
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3)
    this.schedule = options.schedule ?? ((callback) => setImmediate(callback))
    this.clearScheduled = options.clearScheduled ?? ((handle) => clearImmediate(handle))
    this.onError =
      options.onError ??
      ((id, error) => console.error(`[evidence-queue] job ${id} falhou definitivamente:`, error))
    this.onFailure = options.onFailure ?? (() => undefined)
  }

  enqueue(job: { id: string }): void {
    if (!this.enabled) return
    if (this.seen.has(job.id)) return
    this.seen.add(job.id)
    this.jobs.push({ id: job.id, attempts: 0, enqueuedAt: Date.now() })
    this.kick()
  }

  start(): void {
    this.running = true
    this.kick()
  }

  stop(): void {
    this.running = false
    if (this.scheduled) {
      this.clearScheduled(this.scheduled)
      this.scheduled = null
    }
  }

  status(): EvidenceQueueStatus {
    return {
      name: 'evidence-analysis',
      driver: 'in-process',
      enabled: this.enabled,
      running: this.running,
      inFlight: this.inFlight,
      pending: this.jobs.length,
      processed: this.processedCount,
      failed: this.failedCount,
    }
  }

  private kick(): void {
    if (!this.enabled || !this.running || this.scheduled) return
    const handle = this.schedule(() => {
      this.scheduled = null
      void this.drain()
    })
    // Não segura o processo vivo por causa da fila.
    if (typeof handle.unref === 'function') handle.unref()
    this.scheduled = handle
  }

  private async drain(): Promise<void> {
    if (this.inFlight) return
    this.inFlight = true
    try {
      while (this.running && this.jobs.length > 0) {
        const job = this.jobs.shift()!
        try {
          await this.processJob(job.id)
          this.processedCount += 1
          this.seen.delete(job.id)
        } catch (error) {
          job.attempts += 1
          if (job.attempts < this.maxAttempts) {
            this.jobs.push(job)
          } else {
            this.failedCount += 1
            this.seen.delete(job.id)
            // `onError` é o log; `onFailure` é o efeito colateral (persistir FAILED).
            this.onError(job.id, error)
            try {
              await this.onFailure(job.id, error)
            } catch (persistError) {
              console.error(`[evidence-queue] falha ao persistir FAILED do job ${job.id}:`, persistError)
            }
          }
        }
      }
    } finally {
      this.inFlight = false
      if (this.running && this.jobs.length > 0) this.kick()
    }
  }
}

/** Gate do worker: `EVIDENCE_WORKER_ENABLED=1|true|yes` (default desligado). */
export function isEvidenceWorkerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.EVIDENCE_WORKER_ENABLED ?? '').toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

/** Processador default: marca a evidência como DONE (Oracle First). */
async function defaultProcess(id: string): Promise<void> {
  const store = new OracleAppStore()
  await store.withTransaction((tx) => store.markEvidenceDone(tx, { id, analyzedAt: new Date() }))
}

/** Motivo persistível: mensagem do erro truncada no tamanho da coluna (VARCHAR2(500)). */
function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 500)
}

/** Falha definitiva default: persiste STATUS='FAILED' + motivo (Oracle First). */
async function defaultFailure(id: string, error: unknown): Promise<void> {
  const store = new OracleAppStore()
  await store.withTransaction((tx) =>
    store.markEvidenceFailed(tx, { id, reason: failureReason(error), attemptedAt: new Date() }),
  )
}

let cachedQueue: InMemoryEvidenceQueue | null = null

/** Fila singleton do processo (worker in-process). */
export function getEvidenceQueue(): JobQueue {
  cachedQueue ??= new InMemoryEvidenceQueue({
    process: defaultProcess,
    enabled: isEvidenceWorkerEnabled(),
    onFailure: defaultFailure,
  })
  return cachedQueue
}

/** Liga o worker. Retorna `false` quando o gate está desligado. */
export function startEvidenceQueue(): boolean {
  const queue = getEvidenceQueue()
  if (!queue.enabled) return false
  queue.start()
  return true
}

/** Desliga o worker (shutdown). */
export function stopEvidenceQueue(): void {
  cachedQueue?.stop()
}
