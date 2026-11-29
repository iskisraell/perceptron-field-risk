import { describe, expect, it } from 'vitest'
import { buildAnalystPortfolioOverview, type PortfolioOverviewEvent, type PortfolioOverviewInventory } from './portfolio-overview'

const FARM = { id: 'farm-1', name: 'Fazenda Horizonte' }

function inventory(overrides: Partial<PortfolioOverviewInventory> = {}): PortfolioOverviewInventory {
  return {
    equipmentId: 'equipment-1',
    farmId: FARM.id,
    farmName: FARM.name,
    make: 'Marca',
    model: 'Modelo',
    profile: { assetScore: 42, assetClassification: 'BAIXO', trend: 'ESTAVEL' },
    activeSeal: true,
    ...overrides,
  }
}

function event(overrides: Partial<PortfolioOverviewEvent> = {}): PortfolioOverviewEvent {
  return {
    equipmentId: 'equipment-1',
    occurredAt: new Date('2026-08-12T12:00:00.000Z'),
    riskScore: 42,
    classification: 'BAIXO',
    status: 'APPROVED_SEAL',
    needsHumanReview: false,
    divergenceCount: 0,
    ...overrides,
  }
}

describe('buildAnalystPortfolioOverview', () => {
  it('separa escopo atual, perfil vigente e eventos do período', () => {
    const result = buildAnalystPortfolioOverview({
      from: new Date('2026-07-01T00:00:00.000Z'),
      to: new Date('2026-08-31T23:59:59.000Z'),
      farms: [FARM],
      inventory: [
        inventory(),
        inventory({
          equipmentId: 'equipment-2',
          profile: null,
          activeSeal: false,
        }),
      ],
      events: [
        event(),
        event({
          equipmentId: 'equipment-2',
          occurredAt: new Date('2026-08-13T12:00:00.000Z'),
          riskScore: 78,
          classification: 'ALTO',
          status: 'PENDING_REVIEW',
          needsHumanReview: true,
          divergenceCount: 2,
        }),
      ],
    })

    expect(result.scope).toEqual({
      farmCount: 1,
      equipmentCount: 2,
      equipmentWithProfileCount: 1,
      activeSealCount: 1,
    })
    expect(result.coverage).toEqual({ profileRate: 50, sealRate: 50 })
    expect(result.metrics).toEqual({
      inspectionCount: 2,
      avgRiskScore: 60,
      pendingReviewCount: 1,
      alertCount: 1,
      highRiskEquipmentCount: 1,
    })
    expect(result.profileDistribution.find((item) => item.classification === 'BAIXO')).toEqual({
      classification: 'BAIXO',
      count: 1,
      averageScore: 42,
    })
    expect(result.byFarm[0]).toMatchObject({
      equipmentCount: 2,
      equipmentWithProfileCount: 1,
      activeSealCount: 1,
      inspectionCount: 2,
      avgRiskScore: 60,
      avgAssetScore: 42,
      coverageRate: 50,
    })
    expect(result.attention).toHaveLength(1)
    expect(result.attention[0]).toMatchObject({ equipmentId: 'equipment-2', pendingReviewCount: 1, divergenceCount: 2 })
  })

  it('mantém a média mensal por equipamento mesmo quando há mais de cinco outliers', () => {
    const inventoryRows = Array.from({ length: 6 }, (_, index) => inventory({ equipmentId: `equipment-${index}` }))
    const events = inventoryRows.map((item, index) => event({ equipmentId: item.equipmentId, riskScore: index === 5 ? 100 : 0 }))
    const result = buildAnalystPortfolioOverview({
      from: new Date('2026-08-01T00:00:00.000Z'),
      to: new Date('2026-08-31T23:59:59.000Z'),
      farms: [FARM],
      inventory: inventoryRows,
      events,
    })

    expect(result.evolution.points[0]?.averageRiskScore).toBe(17)
    expect(result.evolution.averageRiskScore).toBe(17)
  })
})
