/**
 * seals.test.ts — POST /api/seals/:id/reissue (slice A1 da fila do Selo).
 *
 * Unit-only (sem banco/Clerk reais), no padrão do harness vitest atual:
 * - revisor/produtor só reemitem selo cuja farm atual do equipamento está no escopo;
 * - admin reemite sem tocar em `getEquipment`;
 * - selo fora do escopo → 403, inexistente → 404, não-ACTIVE → 409 (sem rotacionar);
 * - o token cru só aparece na resposta; o store recebe apenas o SHA-256.
 */
import { createHash } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getAuth: vi.fn(),
  reader: { getSeal: vi.fn(), getEquipment: vi.fn() },
  store: { withTransaction: vi.fn(), rotateQrToken: vi.fn(), writeAudit: vi.fn() },
}))

vi.mock('@clerk/express', () => ({ getAuth: (...args: unknown[]) => h.getAuth(...args) }))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    getSeal = h.reader.getSeal
    getEquipment = h.reader.getEquipment
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    withTransaction = h.store.withTransaction
    rotateQrToken = h.store.rotateQrToken
    writeAudit = h.store.writeAudit
  },
}))

import { reissueSealHandler, SEAL_REISSUE_ROLES } from './seals'

const VALID_UNTIL = new Date('2027-08-27T12:00:00Z')
const ACTIVE_SEAL = { id: 'seal-1', equipmentId: 'eq-1', status: 'ACTIVE', validUntil: VALID_UNTIL }

function ctx(overrides: Record<string, unknown> = {}) {
  return { isAdmin: false, farmIds: ['farm-a'], userId: 'u-1', clerkUserId: 'clerk-1', ...overrides }
}

function request(id = 'seal-1', requestCtx: Record<string, unknown> = ctx()) {
  return { requestId: 'req-1', params: { id }, ctx: requestCtx }
}

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

beforeEach(() => {
  vi.clearAllMocks()
  h.store.withTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({}))
  h.store.rotateQrToken.mockResolvedValue(undefined)
  h.store.writeAudit.mockResolvedValue(undefined)
})

describe('POST /api/seals/:id/reissue — papéis', () => {
  it('autoriza revisor, admin e produtor', () => {
    expect(SEAL_REISSUE_ROLES).toEqual(['SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'RURAL_USER'])
  })
})

describe('POST /api/seals/:id/reissue — sucesso', () => {
  it('revisor com farm no escopo reemite: store recebe o hash, resposta traz o token uma vez', async () => {
    h.reader.getSeal.mockResolvedValue(ACTIVE_SEAL)
    h.reader.getEquipment.mockResolvedValue({ id: 'eq-1', currentFarmId: 'farm-a' })
    const res = responseMock()

    await reissueSealHandler(request() as never, res as never, vi.fn())

    expect(h.store.rotateQrToken).toHaveBeenCalledTimes(1)
    const params = h.store.rotateQrToken.mock.calls[0][1] as {
      id: string
      sealId: string
      tokenHash: string
      expiresAt: Date | null
    }
    expect(params).toMatchObject({ sealId: 'seal-1', id: expect.any(String), expiresAt: VALID_UNTIL })
    expect(params.tokenHash).toHaveLength(64)

    expect(res.status).toHaveBeenCalledWith(200)
    const payload = res.json.mock.calls[0][0]
    expect(payload.id).toBe('seal-1')
    expect(typeof payload.token).toBe('string')
    expect(payload.token.length).toBeGreaterThan(20)
    expect(payload.validUntil).toBe(VALID_UNTIL.toISOString())
    // O store recebeu o SHA-256 do token cru, nunca o token em claro.
    expect(params.tokenHash).toBe(sha256Hex(payload.token))

    expect(h.store.writeAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        entityType: 'seal',
        entityId: 'seal-1',
        action: 'UPDATE',
        after: expect.objectContaining({ event: 'QR_REISSUED', tokenId: params.id }),
      }),
    )
  })

  it('produtor (RURAL_USER) com a farm do equipamento no escopo reemite', async () => {
    h.reader.getSeal.mockResolvedValue(ACTIVE_SEAL)
    h.reader.getEquipment.mockResolvedValue({ id: 'eq-1', currentFarmId: 'farm-a' })
    const res = responseMock()

    await reissueSealHandler(request('seal-1', ctx({ farmIds: ['farm-a'] })) as never, res as never, vi.fn())

    expect(res.status).toHaveBeenCalledWith(200)
    expect(h.store.rotateQrToken).toHaveBeenCalledTimes(1)
  })

  it('admin reemite globalmente sem consultar a farm do equipamento', async () => {
    h.reader.getSeal.mockResolvedValue(ACTIVE_SEAL)
    const res = responseMock()

    await reissueSealHandler(request('seal-1', ctx({ isAdmin: true, farmIds: [] })) as never, res as never, vi.fn())

    expect(h.reader.getEquipment).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(200)
    expect(h.store.rotateQrToken).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/seals/:id/reissue — bloqueios', () => {
  it('selo fora do escopo → 403 SCOPE_FORBIDDEN sem rotacionar', async () => {
    h.reader.getSeal.mockResolvedValue(ACTIVE_SEAL)
    h.reader.getEquipment.mockResolvedValue({ id: 'eq-1', currentFarmId: 'farm-b' })
    const res = responseMock()

    await expect(
      reissueSealHandler(request('seal-1', ctx({ farmIds: ['farm-a'] })) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'SCOPE_FORBIDDEN' })
    expect(h.store.rotateQrToken).not.toHaveBeenCalled()
  })

  it('selo inexistente → 404 NOT_FOUND sem rotacionar', async () => {
    h.reader.getSeal.mockResolvedValue(null)
    const res = responseMock()

    await expect(
      reissueSealHandler(request('seal-x') as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(h.store.rotateQrToken).not.toHaveBeenCalled()
  })

  it('selo não-ACTIVE → 409 STATE_CONFLICT sem rotacionar', async () => {
    h.reader.getSeal.mockResolvedValue({ ...ACTIVE_SEAL, status: 'REVOKED' })
    h.reader.getEquipment.mockResolvedValue({ id: 'eq-1', currentFarmId: 'farm-a' })
    const res = responseMock()

    await expect(
      reissueSealHandler(request() as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(h.store.rotateQrToken).not.toHaveBeenCalled()
  })
})
