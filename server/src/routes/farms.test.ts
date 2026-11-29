/**
 * farms.test.ts — RBAC + escopo de linha de GET /api/farms (S4/Q-6).
 *
 * Unit-only (sem banco/Clerk reais), no padrão do harness vitest atual:
 * - FIELD_OPERATOR passa na guarda de role da rota (FARMS_READ_ROLES);
 * - o handler entrega apenas as fazendas do escopo (`ctx.farmIds`);
 * - a resposta inclui `organizationId` (novo campo aditivo do serializer).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getAuth, listFarms, listActiveGeofenceVersions } = vi.hoisted(() => ({
  getAuth: vi.fn(),
  listFarms: vi.fn(),
  listActiveGeofenceVersions: vi.fn(),
}))

vi.mock('@clerk/express', () => ({ getAuth: () => getAuth() }))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    listFarms = listFarms
    listActiveGeofenceVersions = listActiveGeofenceVersions
  },
}))

import { FARMS_READ_ROLES, listFarmsHandler } from './farms'
import { requireRole } from '../middleware/requireRole'

const FARM_A = {
  id: 'farm-a',
  organizationId: 'org-a',
  name: 'Fazenda A',
  city: 'Ribeirão Preto',
  uf: 'SP',
  region: null,
  cep: null,
  lat: null,
  lng: null,
  cropType: null,
  active: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
}

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

beforeEach(() => {
  getAuth.mockReset()
  listFarms.mockReset()
  listActiveGeofenceVersions.mockReset()
  listActiveGeofenceVersions.mockResolvedValue(new Map())
})

describe('GET /api/farms — allowlist de leitura (S4)', () => {
  it('inclui FIELD_OPERATOR para o operador enxergar a frota das fazendas atribuídas', () => {
    expect(FARMS_READ_ROLES).toContain('FIELD_OPERATOR')
  })

  it('FIELD_OPERATOR autenticado passa na guarda de role (next sem erro)', () => {
    getAuth.mockReturnValue({
      isAuthenticated: true,
      userId: 'user-op',
      sessionClaims: { public_metadata: { role: 'FIELD_OPERATOR' } },
    })
    const next = vi.fn()
    requireRole(...FARMS_READ_ROLES)({} as never, {} as never, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0]).toHaveLength(0)
  })

  it('RURAL_USER continua autorizado; role válida fora da lista é barrada', () => {
    getAuth.mockReturnValue({
      isAuthenticated: true,
      userId: 'user-1',
      sessionClaims: { public_metadata: { role: 'RURAL_USER' } },
    })
    const nextOk = vi.fn()
    requireRole(...FARMS_READ_ROLES)({} as never, {} as never, nextOk)
    expect(nextOk.mock.calls[0]).toHaveLength(0)

    getAuth.mockReturnValue({
      isAuthenticated: true,
      userId: 'user-2',
      sessionClaims: { public_metadata: { role: 'DATA_ADMIN_DEMO' } },
    })
    const nextForbidden = vi.fn()
    requireRole(...FARMS_READ_ROLES)({} as never, {} as never, nextForbidden)
    expect(nextForbidden.mock.calls[0][0]).toBeTruthy()
  })
})

describe('GET /api/farms — escopo por linha + organizationId (S4)', () => {
  it('usa ctx.farmIds, devolve só o escopo e inclui organizationId', async () => {
    listFarms.mockResolvedValue({ rows: [FARM_A], total: 1 })
    const req = { query: {}, requestId: 'req-1', ctx: { isAdmin: false, farmIds: ['farm-a'] } }
    const res = responseMock()

    await listFarmsHandler(req as never, res as never, vi.fn())

    expect(listFarms).toHaveBeenCalledWith({ farmIds: ['farm-a'], page: 1, pageSize: 20, includeInactive: false })
    expect(res.status).toHaveBeenCalledWith(200)
    const payload = res.json.mock.calls[0][0]
    expect(payload.data).toHaveLength(1)
    expect(payload.data[0].id).toBe('farm-a')
    expect(payload.data[0].organizationId).toBe('org-a')
    expect(payload.total).toBe(1)
  })

  it('operador sem fazendas no escopo recebe lista vazia (least privilege)', async () => {
    listFarms.mockResolvedValue({ rows: [], total: 0 })
    const req = { query: {}, requestId: 'req-2', ctx: { isAdmin: false, farmIds: [] } }
    const res = responseMock()

    await listFarmsHandler(req as never, res as never, vi.fn())

    expect(listFarms).toHaveBeenCalledWith({ farmIds: [], page: 1, pageSize: 20, includeInactive: false })
    expect(res.json.mock.calls[0][0].data).toEqual([])
  })
})

describe('GET /api/farms — cerca embutida (perf)', () => {
  it('embute hasGeofence/geofenceVersion com UMA query para os ids da página', async () => {
    listFarms.mockResolvedValue({ rows: [FARM_A], total: 1 })
    listActiveGeofenceVersions.mockResolvedValue(new Map([['farm-a', 3]]))
    const req = { query: {}, requestId: 'req-3', ctx: { isAdmin: false, farmIds: ['farm-a'] } }
    const res = responseMock()

    await listFarmsHandler(req as never, res as never, vi.fn())

    expect(listActiveGeofenceVersions).toHaveBeenCalledTimes(1)
    expect(listActiveGeofenceVersions).toHaveBeenCalledWith(['farm-a'])
    const farm = res.json.mock.calls[0][0].data[0]
    expect(farm.hasGeofence).toBe(true)
    expect(farm.geofenceVersion).toBe(3)
  })

  it('fazenda sem cerca ativa vem com hasGeofence=false e geofenceVersion=null', async () => {
    listFarms.mockResolvedValue({ rows: [FARM_A], total: 1 })
    listActiveGeofenceVersions.mockResolvedValue(new Map())
    const req = { query: {}, requestId: 'req-4', ctx: { isAdmin: false, farmIds: ['farm-a'] } }
    const res = responseMock()

    await listFarmsHandler(req as never, res as never, vi.fn())

    const farm = res.json.mock.calls[0][0].data[0]
    expect(farm.hasGeofence).toBe(false)
    expect(farm.geofenceVersion).toBeNull()
  })
})
