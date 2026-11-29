/**
 * admin-role-requests.test.ts — fila de solicitações de papel no console (ADR-0006).
 *
 * Unit-only: mocka reader/store Oracle + `clerkAdmin`. Prova listagem com join,
 * aprovação (claim no Clerk + espelho + decisão), reprovação sem Clerk, 409 e 404.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  reader: {
    getRoleRequest: vi.fn(),
    listRoleRequests: vi.fn(),
    getUserById: vi.fn(),
  },
  store: {
    withTransaction: vi.fn(),
    decideRoleRequest: vi.fn(),
    updateUserRole: vi.fn(),
    writeAudit: vi.fn(),
    revertRoleRequestDecision: vi.fn(),
  },
  clerkAdmin: { setUserRole: vi.fn() },
}))

vi.mock('@clerk/express', () => ({ getAuth: vi.fn() }))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    getRoleRequest = h.reader.getRoleRequest
    listRoleRequests = h.reader.listRoleRequests
    getUserById = h.reader.getUserById
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    withTransaction = h.store.withTransaction
    decideRoleRequest = h.store.decideRoleRequest
    updateUserRole = h.store.updateUserRole
    writeAudit = h.store.writeAudit
    revertRoleRequestDecision = h.store.revertRoleRequestDecision
  },
}))

vi.mock('../lib/clerk-admin', () => ({ clerkAdmin: h.clerkAdmin }))

import { listRoleRequestsHandler, decideRoleRequestHandler } from './admin'

const PENDING_ROW = {
  id: 'rr-1',
  userId: 'u-1',
  clerkId: 'clerk-1',
  requestedRole: 'FIELD_OPERATOR',
  status: 'PENDING',
  note: 'operador de campo',
  decidedBy: null,
  decisionNote: null,
  requestedAt: new Date('2026-09-15T12:00:00Z'),
  decidedAt: null,
  userName: 'Ana',
  userEmail: 'ana@fazenda.com',
}

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

function listRequest(query: Record<string, unknown> = {}) {
  return { requestId: 'req-1', query, params: {} }
}

function decideRequest(body: unknown) {
  return { requestId: 'req-1', params: { id: 'rr-1' }, ctx: { userId: 'admin-1' }, body }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.store.withTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({}))
  h.store.decideRoleRequest.mockResolvedValue(true)
  h.store.revertRoleRequestDecision.mockResolvedValue(true)
  h.clerkAdmin.setUserRole.mockResolvedValue(undefined)
  h.reader.getUserById.mockResolvedValue({ id: 'u-1', clerkId: 'clerk-1', email: 'ana@fazenda.com', name: 'Ana', role: 'RURAL_USER', active: true, createdAt: new Date() })
})

describe('GET /api/admin/role-requests', () => {
  it('lista PENDING (default) com join do usuário e paginação', async () => {
    h.reader.listRoleRequests.mockResolvedValue({ rows: [PENDING_ROW], total: 1 })
    const res = responseMock()

    await listRoleRequestsHandler(listRequest() as never, res as never, vi.fn())

    expect(h.reader.listRoleRequests).toHaveBeenCalledWith({ status: 'PENDING', page: 1, pageSize: 20 })
    expect(res.status).toHaveBeenCalledWith(200)
    const payload = res.json.mock.calls[0][0]
    expect(payload.total).toBe(1)
    expect(payload.page).toBe(1)
    expect(payload.pageSize).toBe(20)
    expect(payload.hasMore).toBe(false)
    expect(payload.data[0]).toMatchObject({ id: 'rr-1', userName: 'Ana', userEmail: 'ana@fazenda.com', clerkId: 'clerk-1' })
  })

  it('status=ALL remove o filtro de status', async () => {
    h.reader.listRoleRequests.mockResolvedValue({ rows: [], total: 0 })
    const res = responseMock()

    await listRoleRequestsHandler(listRequest({ status: 'ALL' }) as never, res as never, vi.fn())

    expect(h.reader.listRoleRequests).toHaveBeenCalledWith({ status: undefined, page: 1, pageSize: 20 })
  })
})

describe('POST /api/admin/role-requests/:id/decide', () => {
  it('APPROVE escreve o claim no Clerk, espelha o usuário e grava a decisão', async () => {
    h.reader.getRoleRequest.mockResolvedValue(PENDING_ROW)
    const res = responseMock()

    await decideRoleRequestHandler(decideRequest({ decision: 'APPROVE', note: 'ok' }) as never, res as never, vi.fn())

    expect(h.clerkAdmin.setUserRole).toHaveBeenCalledWith('clerk-1', 'FIELD_OPERATOR')
    expect(h.store.updateUserRole).toHaveBeenCalledWith(expect.anything(), { clerkId: 'clerk-1', role: 'FIELD_OPERATOR' })
    expect(h.store.decideRoleRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'rr-1', status: 'APPROVED', decidedBy: 'admin-1', decisionNote: 'ok' }),
    )
    expect(h.store.writeAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entityType: 'role_request', action: 'DECISION' }))
    // A decisão persiste ANTES da escrita do claim: a fila nunca fica atrás do Clerk.
    expect(h.store.decideRoleRequest.mock.invocationCallOrder[0]).toBeLessThan(
      h.clerkAdmin.setUserRole.mock.invocationCallOrder[0],
    )
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toMatchObject({ id: 'rr-1', status: 'APPROVED', requestedRole: 'FIELD_OPERATOR' })
  })

  it('falha do Clerk reverte a decisão e o espelho (fila volta a PENDING)', async () => {
    h.reader.getRoleRequest.mockResolvedValue(PENDING_ROW)
    h.clerkAdmin.setUserRole.mockRejectedValue(new Error('clerk down'))
    const res = responseMock()

    await expect(
      decideRoleRequestHandler(decideRequest({ decision: 'APPROVE' }) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' })

    expect(h.store.revertRoleRequestDecision).toHaveBeenCalledWith(expect.anything(), 'rr-1')
    expect(h.store.updateUserRole).toHaveBeenCalledWith(expect.anything(), { clerkId: 'clerk-1', role: 'RURAL_USER' })
  })

  it('REJECT marca REJECTED sem tocar o Clerk nem o espelho', async () => {
    h.reader.getRoleRequest.mockResolvedValue(PENDING_ROW)
    const res = responseMock()

    await decideRoleRequestHandler(decideRequest({ decision: 'REJECT', note: 'sem vaga' }) as never, res as never, vi.fn())

    expect(h.clerkAdmin.setUserRole).not.toHaveBeenCalled()
    expect(h.store.updateUserRole).not.toHaveBeenCalled()
    expect(h.store.decideRoleRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: 'REJECTED', decisionNote: 'sem vaga' }),
    )
    expect(res.json.mock.calls[0][0]).toMatchObject({ status: 'REJECTED' })
  })

  it('pedido já decidido → 409 sem chamar o Clerk', async () => {
    h.reader.getRoleRequest.mockResolvedValue({ ...PENDING_ROW, status: 'APPROVED' })
    const res = responseMock()

    await expect(
      decideRoleRequestHandler(decideRequest({ decision: 'APPROVE' }) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(h.clerkAdmin.setUserRole).not.toHaveBeenCalled()
  })

  it('id inexistente → 404', async () => {
    h.reader.getRoleRequest.mockResolvedValue(null)
    const res = responseMock()

    await expect(
      decideRoleRequestHandler(decideRequest({ decision: 'REJECT' }) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(h.store.decideRoleRequest).not.toHaveBeenCalled()
  })

  it('corrida: décide retorna false → 409 (rollback da decisão)', async () => {
    h.reader.getRoleRequest.mockResolvedValue(PENDING_ROW)
    h.store.decideRoleRequest.mockResolvedValue(false)
    const res = responseMock()

    await expect(
      decideRoleRequestHandler(decideRequest({ decision: 'APPROVE' }) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(h.store.writeAudit).not.toHaveBeenCalled()
  })
})
