import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestContext } from '../lib/context'

const h = vi.hoisted(() => ({
  resolveUser: vi.fn(),
  listReviewerScope: vi.fn(),
  listFarmIdsByOrganizations: vi.fn(),
  getEquipment: vi.fn(),
}))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    resolveUser = h.resolveUser
    listReviewerScope = h.listReviewerScope
    listFarmIdsByOrganizations = h.listFarmIdsByOrganizations
    getEquipment = h.getEquipment
  },
}))

import { resolveContextSingleFlight, resolveOracle } from './resolveContext'

const context: RequestContext = {
  userId: 'user-1',
  clerkUserId: 'clerk-user-1',
  role: 'RURAL_USER',
  orgIds: ['org-1'],
  farmIds: ['farm-1'],
  reviewerScope: [],
  isAdmin: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.resolveUser.mockResolvedValue({ id: 'u-1', clerkId: 'clerk-user-1', email: '', name: 'R', role: 'SOMPO_REVIEWER', orgIds: ['org-1'] })
  h.listFarmIdsByOrganizations.mockResolvedValue([])
})

describe('resolveContextSingleFlight', () => {
  it('compartilha só a resolução concorrente do mesmo usuário e role', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const resolver = async () => {
      calls += 1
      await gate
      return context
    }

    const first = resolveContextSingleFlight('clerk-user-1', 'RURAL_USER', resolver)
    const second = resolveContextSingleFlight('clerk-user-1', 'RURAL_USER', resolver)

    expect(first).toBe(second)
    release?.()
    await Promise.all([first, second])
    expect(calls).toBe(1)

    await resolveContextSingleFlight('clerk-user-1', 'RURAL_USER', resolver)
    expect(calls).toBe(2)
  })
})

describe('resolveOracle — revisor sem repetição (dedup dentro da requisição)', () => {
  it('chama listFarmIdsByOrganizations UMA vez com as orgs PORTFOLIO deduplicadas', async () => {
    h.listReviewerScope.mockResolvedValue([
      { scopeType: 'PORTFOLIO', farmId: null, equipmentId: null, portfolioOrgId: 'org-1' },
      { scopeType: 'PORTFOLIO', farmId: null, equipmentId: null, portfolioOrgId: 'org-1' },
      { scopeType: 'PORTFOLIO', farmId: null, equipmentId: null, portfolioOrgId: 'org-2' },
      { scopeType: 'FARM', farmId: 'farm-x', equipmentId: null, portfolioOrgId: null },
    ])
    h.listFarmIdsByOrganizations.mockResolvedValue(['farm-p1', 'farm-p2'])

    const ctx = await resolveOracle('clerk-user-1', 'SOMPO_REVIEWER')

    expect(h.listFarmIdsByOrganizations).toHaveBeenCalledTimes(1)
    const orgIds = h.listFarmIdsByOrganizations.mock.calls[0][0] as string[]
    expect(orgIds).toHaveLength(2)
    expect(orgIds).toEqual(expect.arrayContaining(['org-1', 'org-2']))
    expect(ctx.farmIds).toEqual(expect.arrayContaining(['farm-x', 'farm-p1', 'farm-p2']))
    expect(ctx.role).toBe('SOMPO_REVIEWER')
  })

  it('busca cada EQUIPMENT uma única vez (ids deduplicados)', async () => {
    h.listReviewerScope.mockResolvedValue([
      { scopeType: 'EQUIPMENT', farmId: null, equipmentId: 'e-1', portfolioOrgId: null },
      { scopeType: 'EQUIPMENT', farmId: null, equipmentId: 'e-1', portfolioOrgId: null },
      { scopeType: 'EQUIPMENT', farmId: null, equipmentId: 'e-2', portfolioOrgId: null },
    ])
    h.getEquipment.mockResolvedValue({ currentFarmId: 'farm-e' })

    const ctx = await resolveOracle('clerk-user-1', 'SOMPO_REVIEWER')

    expect(h.getEquipment).toHaveBeenCalledTimes(2)
    const ids = h.getEquipment.mock.calls.map((call) => call[0] as string)
    expect(new Set(ids)).toEqual(new Set(['e-1', 'e-2']))
    expect(ctx.farmIds).toEqual(['farm-e'])
    expect(h.listFarmIdsByOrganizations).not.toHaveBeenCalled()
  })
})
