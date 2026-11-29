/**
 * admin-evidence-reprocess.test.ts — reprocessamento de evidência no console (S-C/C2).
 *
 * Unit-only: mocka reader/store Oracle + a fila. Prova que o reprocess de FAILED
 * re-enfileira de verdade (202 QUEUED) com o worker ligado, segue síncrono DONE sem
 * worker (demo/testes), e responde 409/404 para estado/id inválidos.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  reader: { getEvidence: vi.fn() },
  store: {
    withTransaction: vi.fn(),
    reprocessEvidence: vi.fn(),
    markEvidenceDone: vi.fn(),
    writeAudit: vi.fn(),
  },
  queue: { enabled: false, enqueue: vi.fn() },
}))

vi.mock('@clerk/express', () => ({ getAuth: vi.fn() }))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    getEvidence = h.reader.getEvidence
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    withTransaction = h.store.withTransaction
    reprocessEvidence = h.store.reprocessEvidence
    markEvidenceDone = h.store.markEvidenceDone
    writeAudit = h.store.writeAudit
  },
}))

vi.mock('../lib/clerk-admin', () => ({ clerkAdmin: { setUserRole: vi.fn() } }))

vi.mock('../jobs/evidenceQueue', () => ({
  getEvidenceQueue: () => h.queue,
}))

import { reprocessEvidenceHandler } from './admin'

function request(params: Record<string, string> = { id: 'ev-1' }) {
  return { requestId: 'req-1', params, ctx: { userId: 'admin-1' } }
}

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.queue.enabled = false
  h.store.withTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({}))
})

describe('POST /api/admin/evidence/:id/reprocess (S-C)', () => {
  it('FAILED com worker ligado: limpa a evidência, re-enfileira e responde 202 QUEUED', async () => {
    h.reader.getEvidence.mockResolvedValue({ id: 'ev-1', status: 'FAILED' })
    h.queue.enabled = true
    const res = responseMock()

    await reprocessEvidenceHandler(request() as never, res as never, vi.fn())

    expect(h.store.reprocessEvidence).toHaveBeenCalledWith(expect.anything(), 'ev-1')
    expect(h.store.markEvidenceDone).not.toHaveBeenCalled()
    expect(h.queue.enqueue).toHaveBeenCalledWith({ id: 'ev-1' })
    expect(h.store.writeAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entityType: 'evidence_assets', action: 'UPDATE', after: { status: 'QUEUED', reprocess: true } }),
    )
    expect(res.status).toHaveBeenCalledWith(202)
    expect(res.json.mock.calls[0][0]).toEqual({ id: 'ev-1', status: 'QUEUED' })
  })

  it('QUEUED sem worker: mantém o caminho síncrono QUEUED→DONE e responde DONE', async () => {
    h.reader.getEvidence.mockResolvedValue({ id: 'ev-1', status: 'QUEUED' })
    const res = responseMock()

    await reprocessEvidenceHandler(request() as never, res as never, vi.fn())

    expect(h.store.reprocessEvidence).toHaveBeenCalledWith(expect.anything(), 'ev-1')
    expect(h.store.markEvidenceDone).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'ev-1' }))
    expect(h.queue.enqueue).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(202)
    expect(res.json.mock.calls[0][0]).toEqual({ id: 'ev-1', status: 'DONE' })
  })

  it('estado diferente de FAILED/QUEUED → 409 sem tocar o store nem a fila', async () => {
    h.reader.getEvidence.mockResolvedValue({ id: 'ev-1', status: 'DONE' })
    const res = responseMock()

    await expect(reprocessEvidenceHandler(request() as never, res as never, vi.fn())).rejects.toMatchObject({
      code: 'STATE_CONFLICT',
    })
    expect(h.store.withTransaction).not.toHaveBeenCalled()
    expect(h.queue.enqueue).not.toHaveBeenCalled()
  })

  it('id inexistente → 404 sem transação', async () => {
    h.reader.getEvidence.mockResolvedValue(null)
    const res = responseMock()

    await expect(reprocessEvidenceHandler(request() as never, res as never, vi.fn())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(h.store.withTransaction).not.toHaveBeenCalled()
  })
})
