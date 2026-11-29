/**
 * onboarding.test.ts — rotas de onboarding autosserviço (ADR-0006 / slice O-B).
 *
 * Unit-only (sem banco/Clerk reais): mocka `@clerk/express`, o reader/store Oracle e
 * o `clerkAdmin`. Prova os 4 estados do status, o bootstrap idempotente (create/replay/
 * backfill/claim), o conflito de claim e o ciclo de pedido de papel.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getAuth: vi.fn(),
  reader: {
    resolveUser: vi.fn(),
    getPendingRoleRequest: vi.fn(),
    listFarmIdsByOrganizations: vi.fn(),
    getOrganization: vi.fn(),
    getMembershipByOrgAndUser: vi.fn(),
  },
  store: {
    withTransaction: vi.fn(),
    upsertUser: vi.fn(),
    createOrganization: vi.fn(),
    addMembership: vi.fn(),
    writeAudit: vi.fn(),
    createRoleRequest: vi.fn(),
    lockUserForUpdate: vi.fn(),
    findOwnedFarmOrg: vi.fn(),
  },
  clerkAdmin: { getUserProfile: vi.fn(), setUserRole: vi.fn() },
  uuidSeq: { n: 0 },
}))

vi.mock('@clerk/express', () => ({ getAuth: (...args: unknown[]) => h.getAuth(...args) }))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    resolveUser = h.reader.resolveUser
    getPendingRoleRequest = h.reader.getPendingRoleRequest
    listFarmIdsByOrganizations = h.reader.listFarmIdsByOrganizations
    getOrganization = h.reader.getOrganization
    getMembershipByOrgAndUser = h.reader.getMembershipByOrgAndUser
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    withTransaction = h.store.withTransaction
    upsertUser = h.store.upsertUser
    createOrganization = h.store.createOrganization
    addMembership = h.store.addMembership
    writeAudit = h.store.writeAudit
    createRoleRequest = h.store.createRoleRequest
    lockUserForUpdate = h.store.lockUserForUpdate
    findOwnedFarmOrg = h.store.findOwnedFarmOrg
  },
  isOracleUniqueViolation: (err: unknown) => (err as { errorNum?: number } | undefined)?.errorNum === 1,
}))

vi.mock('../lib/clerk-admin', () => ({ clerkAdmin: h.clerkAdmin }))

vi.mock('../lib/uuid', () => ({ uuidv7: () => `gen-${++h.uuidSeq.n}` }))

import {
  onboardingStatusHandler,
  onboardingBootstrapHandler,
  onboardingRoleRequestHandler,
} from './onboarding'

const ORG_FARM = {
  id: 'org-1',
  type: 'FARM',
  name: 'Fazenda Boa Vista',
  cnpj: null,
  status: 'ACTIVE',
  createdAt: new Date('2026-09-15T12:00:00Z'),
}

const MIRRORED_USER = {
  id: 'u-1',
  clerkId: 'clerk-1',
  email: 'ana@fazenda.com',
  name: 'Ana',
  role: 'RURAL_USER',
  orgIds: [] as string[],
}

function signedIn(role?: string) {
  h.getAuth.mockReturnValue({
    isAuthenticated: true,
    userId: 'clerk-1',
    sessionClaims: role ? { public_metadata: { role } } : {},
  })
}

function request(body: unknown = {}) {
  return { requestId: 'req-1', body, query: {}, params: {} }
}

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.uuidSeq.n = 0
  h.store.withTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({}))
  h.store.lockUserForUpdate.mockResolvedValue(undefined)
  h.store.findOwnedFarmOrg.mockResolvedValue(null)
  h.clerkAdmin.setUserRole.mockResolvedValue(undefined)
  h.clerkAdmin.getUserProfile.mockResolvedValue({ email: 'ana@fazenda.com', name: 'Ana', role: null })
})

// ---------------------------------------------------------------------------
// GET /api/onboarding/status — 4 estados
// ---------------------------------------------------------------------------

describe('onboarding status', () => {
  it('sem claim e sem pedido → NEEDS_ROLE', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(MIRRORED_USER)
    h.reader.getPendingRoleRequest.mockResolvedValue(null)
    h.reader.listFarmIdsByOrganizations.mockResolvedValue([])
    const res = responseMock()

    await onboardingStatusHandler(request() as never, res as never, vi.fn())

    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toMatchObject({
      state: 'NEEDS_ROLE',
      role: null,
      organizationId: null,
      farmsCount: 0,
      pendingRoleRequest: null,
    })
  })

  it('sem claim com PENDING → AWAITING_ROLE_APPROVAL e devolve o pedido', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(MIRRORED_USER)
    h.reader.getPendingRoleRequest.mockResolvedValue({
      id: 'rr-1',
      requestedRole: 'FIELD_OPERATOR',
      status: 'PENDING',
      note: 'operador',
      requestedAt: new Date('2026-09-15T12:00:00Z'),
      clerkId: 'clerk-1',
      userId: 'u-1',
    })
    h.reader.listFarmIdsByOrganizations.mockResolvedValue([])
    const res = responseMock()

    await onboardingStatusHandler(request() as never, res as never, vi.fn())

    const payload = res.json.mock.calls[0][0]
    expect(payload.state).toBe('AWAITING_ROLE_APPROVAL')
    expect(payload.pendingRoleRequest).toMatchObject({ id: 'rr-1', requestedRole: 'FIELD_OPERATOR' })
  })

  it('claim RURAL_USER sem fazenda → NEEDS_FARM', async () => {
    signedIn('RURAL_USER')
    h.reader.resolveUser.mockResolvedValue({ ...MIRRORED_USER, orgIds: ['org-1'] })
    h.reader.getPendingRoleRequest.mockResolvedValue(null)
    h.reader.listFarmIdsByOrganizations.mockResolvedValue([])
    h.reader.getOrganization.mockResolvedValue(ORG_FARM)
    const res = responseMock()

    await onboardingStatusHandler(request() as never, res as never, vi.fn())

    expect(res.json.mock.calls[0][0]).toMatchObject({ state: 'NEEDS_FARM', farmsCount: 0, organizationId: 'org-1' })
  })

  it('claim RURAL_USER com fazenda → READY (org FARM)', async () => {
    signedIn('RURAL_USER')
    h.reader.resolveUser.mockResolvedValue({ ...MIRRORED_USER, orgIds: ['org-1'] })
    h.reader.getPendingRoleRequest.mockResolvedValue(null)
    h.reader.listFarmIdsByOrganizations.mockResolvedValue(['farm-1'])
    h.reader.getOrganization.mockResolvedValue(ORG_FARM)
    const res = responseMock()

    await onboardingStatusHandler(request() as never, res as never, vi.fn())

    expect(res.json.mock.calls[0][0]).toMatchObject({
      state: 'READY',
      role: 'RURAL_USER',
      organizationId: 'org-1',
      organizationName: 'Fazenda Boa Vista',
      farmsCount: 1,
    })
  })

  it('usuário não espelhado responde NEEDS_ROLE sem explodir', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(null)
    const res = responseMock()

    await onboardingStatusHandler(request() as never, res as never, vi.fn())

    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toMatchObject({ state: 'NEEDS_ROLE', organizationId: null, farmsCount: 0 })
  })
})

// ---------------------------------------------------------------------------
// POST /api/onboarding/bootstrap
// ---------------------------------------------------------------------------

describe('onboarding bootstrap', () => {
  it('cria org FARM + membership OWNER + audit e escreve o claim quando ausente', async () => {
    signedIn()
    // Backfill: 1ª leitura null, 2ª já espelhado.
    h.reader.resolveUser
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...MIRRORED_USER, id: 'gen-1', orgIds: [] })
    const res = responseMock()

    await onboardingBootstrapHandler(request() as never, res as never, vi.fn())

    expect(h.clerkAdmin.getUserProfile).toHaveBeenCalledWith('clerk-1')
    expect(h.store.upsertUser).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ clerkId: 'clerk-1', role: 'RURAL_USER' }),
    )
    expect(h.store.createOrganization).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ type: 'FARM', cnpj: null, name: 'Fazendas de Ana' }),
    )
    expect(h.store.addMembership).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ role: 'OWNER', status: 'ACTIVE', userId: 'gen-1' }),
    )
    expect(h.store.writeAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'CREATE' }))
    expect(h.clerkAdmin.setUserRole).toHaveBeenCalledWith('clerk-1', 'RURAL_USER')

    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json.mock.calls[0][0]).toMatchObject({
      organizationId: 'gen-2',
      organizationName: 'Fazendas de Ana',
      created: true,
      role: 'RURAL_USER',
    })
  })

  it('replay: org FARM já existe com membership OWNER ACTIVE → 200 sem criar de novo', async () => {
    signedIn('RURAL_USER')
    h.reader.resolveUser.mockResolvedValue({ ...MIRRORED_USER, orgIds: ['org-1'] })
    h.store.findOwnedFarmOrg.mockResolvedValue({ id: 'org-1', name: 'Fazenda Boa Vista' })
    const res = responseMock()

    await onboardingBootstrapHandler(request() as never, res as never, vi.fn())

    expect(h.store.lockUserForUpdate).toHaveBeenCalledWith(expect.anything(), 'u-1')
    expect(h.store.createOrganization).not.toHaveBeenCalled()
    // Claim já é RURAL_USER → não reescreve no Clerk.
    expect(h.clerkAdmin.setUserRole).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toMatchObject({ organizationId: 'org-1', created: false, role: 'RURAL_USER' })
  })

  it('replay com claim ausente reescreve o claim (recuperação de falha do Clerk)', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue({ ...MIRRORED_USER, orgIds: ['org-1'] })
    h.store.findOwnedFarmOrg.mockResolvedValue({ id: 'org-1', name: 'Fazenda Boa Vista' })
    const res = responseMock()

    await onboardingBootstrapHandler(request() as never, res as never, vi.fn())

    expect(h.store.createOrganization).not.toHaveBeenCalled()
    expect(h.clerkAdmin.setUserRole).toHaveBeenCalledWith('clerk-1', 'RURAL_USER')
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it('claim existente não-produtor → 409 STATE_CONFLICT', async () => {
    signedIn('SOMPO_REVIEWER')
    const res = responseMock()

    await expect(
      onboardingBootstrapHandler(request() as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(h.store.createOrganization).not.toHaveBeenCalled()
  })

  it('falha ao escrever o claim no Clerk → 500 INTERNAL_ERROR com retry', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(MIRRORED_USER)
    h.clerkAdmin.setUserRole.mockRejectedValue(new Error('clerk down'))
    const res = responseMock()

    await expect(
      onboardingBootstrapHandler(request() as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' })
  })
})

// ---------------------------------------------------------------------------
// POST /api/onboarding/role-requests
// ---------------------------------------------------------------------------

describe('onboarding role-requests', () => {
  it('cria o pedido (201) quando não existe PENDING', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(MIRRORED_USER)
    h.reader.getPendingRoleRequest.mockResolvedValue(null)
    const res = responseMock()

    await onboardingRoleRequestHandler(
      request({ requestedRole: 'FIELD_OPERATOR', note: 'campo' }) as never,
      res as never,
      vi.fn(),
    )

    expect(h.store.createRoleRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: 'u-1', clerkId: 'clerk-1', requestedRole: 'FIELD_OPERATOR', note: 'campo' }),
    )
    expect(res.status).toHaveBeenCalledWith(201)
    expect(res.json.mock.calls[0][0]).toMatchObject({ requestedRole: 'FIELD_OPERATOR', status: 'PENDING', created: true })
  })

  it('replay: PENDING existente → 200 sem duplicar', async () => {
    signedIn()
    h.reader.resolveUser.mockResolvedValue(MIRRORED_USER)
    h.reader.getPendingRoleRequest.mockResolvedValue({
      id: 'rr-9',
      requestedRole: 'SOMPO_REVIEWER',
      status: 'PENDING',
      note: null,
      requestedAt: new Date('2026-09-15T12:00:00Z'),
      clerkId: 'clerk-1',
      userId: 'u-1',
    })
    const res = responseMock()

    await onboardingRoleRequestHandler(
      request({ requestedRole: 'SOMPO_REVIEWER' }) as never,
      res as never,
      vi.fn(),
    )

    expect(h.store.createRoleRequest).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0]).toMatchObject({ id: 'rr-9', created: false })
  })

  it('claim existente → 409 STATE_CONFLICT', async () => {
    signedIn('RURAL_USER')
    const res = responseMock()

    await expect(
      onboardingRoleRequestHandler(request({ requestedRole: 'DATA_ADMIN_DEMO' }) as never, res as never, vi.fn()),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(h.store.createRoleRequest).not.toHaveBeenCalled()
  })
})
