/**
 * equipment-batch.test.ts — perf de leitura em lote no /api/equipment.
 *
 * Unit-only: mocka o OracleAppReader. Cobre:
 * - lista inclui `latestLateralEvidenceId` (presente/ausente);
 * - `POST /api/equipment/profiles` reusa o serializer singular, escopa por ctx.farmIds,
 *   omite ids fora do escopo/sem perfil e faz as queries em lote;
 * - validação zod do batch (limite 50 e lista vazia).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  listEquipment: vi.fn(),
  listEquipmentByIds: vi.fn(),
  listProfilesByIds: vi.fn(),
  listSealsByIds: vi.fn(),
}))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    listEquipment = h.listEquipment
    listEquipmentByIds = h.listEquipmentByIds
    listProfilesByIds = h.listProfilesByIds
    listSealsByIds = h.listSealsByIds
  },
}))

import { equipmentProfilesBatchHandler, listEquipmentHandler } from './equipment'

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

const E1 = '11111111-1111-4111-8111-111111111111'
const E2 = '22222222-2222-4222-8222-222222222222'
const E3 = '33333333-3333-4333-8333-333333333333'
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function equipment(id: string, farmId: string | null, currentProfileId: string | null = null, currentSealId: string | null = null) {
  return {
    id,
    organizationId: 'org-1',
    currentFarmId: farmId,
    name: `Ativo ${id}`,
    type: 'TRATOR',
    make: 'Case',
    model: 'IH',
    serialNumber: `S-${id}`,
    fabricationYear: 2021,
    totalOperatingHours: null,
    operationModeDefault: 'CAMPO',
    status: 'APPROVED_SEAL',
    currentProfileId,
    currentSealId,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  }
}

function profile(id: string, equipmentId: string) {
  return {
    id,
    equipmentId,
    profileVersion: 'v1',
    assetScore: 80,
    assetClassification: 'BAIXO',
    trend: 'ESTAVEL',
    verdictJson: {
      trend_basis: 'duas vistorias estáveis',
      axis_summary: [],
      compliance: { consistent: true, consistent_axis: 'operacional', inconsistent_axis: null, observations: [] },
      history_flags: [],
      seal: { eligible: true, reason: 'ELIGIBLE', blocking_flags: [] },
      awaiting_review: false,
      recommendation: 'manter',
      ai_confidence: 0.9,
      needs_human_review: false,
    },
    window: { included_count: 2, min_at: '2026-01-01', max_at: '2026-01-02', pending_review_count: 0 },
    createdAt: new Date('2026-01-02T00:00:00Z'),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/equipment — evidência da miniatura', () => {
  it('inclui latestLateralEvidenceId quando existe e null quando não existe', async () => {
    h.listEquipment.mockResolvedValue({
      rows: [
        { equipment: equipment(E1, 'farm-1'), myInspectionCount: 0, latestLateralEvidenceId: 'ev-1' },
        { equipment: equipment(E2, 'farm-1'), myInspectionCount: 0, latestLateralEvidenceId: null },
      ],
      total: 2,
    })
    const req = { query: {}, requestId: 'req-1', ctx: { isAdmin: false, farmIds: ['farm-1'], role: 'RURAL_USER', userId: 'u-1' } }
    const res = responseMock()

    await listEquipmentHandler(req as never, res as never, vi.fn())

    const data = res.json.mock.calls[0][0].data
    expect(data[0].latestLateralEvidenceId).toBe('ev-1')
    expect(data[1].latestLateralEvidenceId).toBeNull()
  })
})

describe('POST /api/equipment/profiles — batch', () => {
  it('devolve perfis do escopo, reusa o serializer e omite fora do escopo/sem perfil', async () => {
    h.listEquipmentByIds.mockResolvedValue([
      equipment(E1, 'farm-1', P1),
      equipment(E2, 'farm-2', P2), // fora do escopo
      equipment(E3, 'farm-1', null), // sem perfil vigente
    ])
    h.listProfilesByIds.mockResolvedValue([profile(P1, E1)])
    h.listSealsByIds.mockResolvedValue([])
    const req = { body: { ids: [E1, E2, E3] }, requestId: 'req-2', ctx: { isAdmin: false, farmIds: ['farm-1'] } }
    const res = responseMock()

    await equipmentProfilesBatchHandler(req as never, res as never, vi.fn())

    // Queries em lote (uma vez), não loop de getEquipmentProfile.
    expect(h.listEquipmentByIds).toHaveBeenCalledTimes(1)
    expect(h.listProfilesByIds).toHaveBeenCalledTimes(1)
    expect(h.listProfilesByIds).toHaveBeenCalledWith([P1])

    const profiles = res.json.mock.calls[0][0].profiles
    expect(Object.keys(profiles)).toEqual([E1])
    expect(profiles[E1]).toMatchObject({ equipmentId: E1, assetScore: 80, assetClassification: 'BAIXO' })
    expect(res.status).toHaveBeenCalledWith(200)
  })

  it('admin enxerga todos os ids (sem filtro de fazenda)', async () => {
    h.listEquipmentByIds.mockResolvedValue([equipment(E2, 'farm-9', P2)])
    h.listProfilesByIds.mockResolvedValue([profile(P2, E2)])
    h.listSealsByIds.mockResolvedValue([])
    const req = { body: { ids: [E2] }, requestId: 'req-3', ctx: { isAdmin: true, farmIds: [] } }
    const res = responseMock()

    await equipmentProfilesBatchHandler(req as never, res as never, vi.fn())

    expect(Object.keys(res.json.mock.calls[0][0].profiles)).toEqual([E2])
  })

  it('rejeita lista vazia (zod min 1)', async () => {
    const req = { body: { ids: [] }, requestId: 'req-4', ctx: { isAdmin: false, farmIds: [] } }
    await expect(equipmentProfilesBatchHandler(req as never, responseMock() as never, vi.fn())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
  })

  it('rejeita mais de 50 ids (zod max 50)', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
    const req = { body: { ids }, requestId: 'req-5', ctx: { isAdmin: false, farmIds: [] } }
    await expect(equipmentProfilesBatchHandler(req as never, responseMock() as never, vi.fn())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
  })
})
