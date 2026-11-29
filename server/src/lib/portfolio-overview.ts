import type {
  AnalystPortfolioOverview,
  AnalystPortfolioOverviewAttention,
  AnalystPortfolioOverviewFarm,
  Classification,
  FleetEvolution,
  FleetEvolutionDriver,
  FleetEvolutionPoint,
  InspectionStatus,
  Trend,
} from '../types/contracts'

const CLASSIFICATIONS: Classification[] = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO']

export interface PortfolioOverviewFarm {
  id: string
  name: string
}

export interface PortfolioOverviewInventory {
  equipmentId: string
  farmId: string
  farmName: string
  make: string
  model: string
  profile: {
    assetScore: number
    assetClassification: Classification
    trend: Trend
  } | null
  activeSeal: boolean
}

export interface PortfolioOverviewEvent {
  equipmentId: string
  occurredAt: Date
  riskScore: number
  classification: Classification
  status: InspectionStatus
  needsHumanReview: boolean
  divergenceCount: number
}

interface MonthlyEquipment {
  equipmentId: string
  make: string
  model: string
  scores: number[]
  occurredAt: Date
}

interface FarmAccumulator {
  equipmentIds: Set<string>
  profileScores: number[]
  activeSealCount: number
  events: PortfolioOverviewEvent[]
}

function average(values: number[]): number | null {
  return values.length > 0 ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null
}

function monthStart(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1))
}

function monthKey(value: Date): string {
  return monthStart(value).toISOString().slice(0, 7)
}

function percentage(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0
}

function buildEvolution(
  from: Date,
  to: Date,
  inventory: PortfolioOverviewInventory[],
  events: PortfolioOverviewEvent[],
): FleetEvolution {
  const months = new Map<string, Map<string, MonthlyEquipment>>()
  for (const event of events) {
    const key = monthKey(event.occurredAt)
    const month = months.get(key) ?? new Map<string, MonthlyEquipment>()
    const item = month.get(event.equipmentId)
    const equipment = inventory.find((row) => row.equipmentId === event.equipmentId)
    if (item) {
      item.scores.push(event.riskScore)
    } else {
      month.set(event.equipmentId, {
        equipmentId: event.equipmentId,
        make: equipment?.make ?? 'Equipamento',
        model: equipment?.model ?? event.equipmentId.slice(0, 8),
        scores: [event.riskScore],
        occurredAt: monthStart(event.occurredAt),
      })
    }
    months.set(key, month)
  }

  const monthlyAverages: number[] = []
  const points: FleetEvolutionPoint[] = [...months.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, month]) => {
      const rows = [...month.values()]
      const monthlyScores = rows.map((row) => average(row.scores) ?? 0)
      monthlyAverages.push(...monthlyScores)
      const pointAverage = average(monthlyScores) ?? 0
      const outliers: FleetEvolutionDriver[] = rows
        .map((row) => {
          const score = average(row.scores) ?? 0
          const delta = score - pointAverage
          return {
            equipmentId: row.equipmentId,
            make: row.make,
            model: row.model,
            averageRiskScore: score,
            deltaFromMean: delta,
            direction: delta >= 0 ? 'ABOVE' as const : 'BELOW' as const,
            inspectionCount: row.scores.length,
          }
        })
        .sort((left, right) => Math.abs(right.deltaFromMean) - Math.abs(left.deltaFromMean))
        .slice(0, 5)

      return {
        at: new Date(`${key}-01T00:00:00.000Z`).toISOString(),
        averageRiskScore: pointAverage,
        equipmentCount: rows.length,
        inspectionCount: rows.reduce((count, row) => count + row.scores.length, 0),
        outliers,
      }
    })

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    averageRiskScore: average(monthlyAverages),
    equipmentCount: new Set(events.map((event) => event.equipmentId)).size,
    inspectionCount: events.length,
    points,
  }
}

function buildAttention(
  inventory: PortfolioOverviewInventory[],
  events: PortfolioOverviewEvent[],
): AnalystPortfolioOverviewAttention[] {
  const eventMap = new Map<string, PortfolioOverviewEvent[]>()
  for (const event of events) {
    const rows = eventMap.get(event.equipmentId) ?? []
    rows.push(event)
    eventMap.set(event.equipmentId, rows)
  }

  return inventory
    .map((item) => {
      const rows = eventMap.get(item.equipmentId) ?? []
      const latest = [...rows].sort((left, right) => right.occurredAt.getTime() - left.occurredAt.getTime())[0]
      return {
        item,
        attention: {
          equipmentId: item.equipmentId,
          farmId: item.farmId,
          farmName: item.farmName,
          make: item.make,
          model: item.model,
          latestRiskScore: latest?.riskScore ?? null,
          assetScore: item.profile?.assetScore ?? null,
          latestClassification: latest?.classification ?? null,
          assetClassification: item.profile?.assetClassification ?? null,
          trend: item.profile?.trend ?? null,
          pendingReviewCount: rows.filter((event) => event.status === 'PENDING_REVIEW').length,
          highRiskInspectionCount: rows.filter((event) => event.riskScore >= 70).length,
          divergenceCount: rows.reduce((count, event) => count + event.divergenceCount, 0),
        },
      }
    })
    .filter(({ attention }) => attention.pendingReviewCount > 0 || attention.highRiskInspectionCount > 0 || attention.divergenceCount > 0)
    .sort((left, right) => {
      const priority = (item: AnalystPortfolioOverviewAttention) =>
        item.pendingReviewCount * 1000 + item.highRiskInspectionCount * 30 + item.divergenceCount * 20 + (item.latestRiskScore ?? -1)
      return priority(right.attention) - priority(left.attention)
    })
    .slice(0, 6)
    .map(({ attention }) => attention)
}

export function buildAnalystPortfolioOverview(input: {
  from: Date
  to: Date
  farms: PortfolioOverviewFarm[]
  inventory: PortfolioOverviewInventory[]
  events: PortfolioOverviewEvent[]
}): AnalystPortfolioOverview {
  const { from, to, farms, inventory, events } = input
  const equipmentWithProfileCount = inventory.filter((item) => item.profile != null).length
  const activeSealCount = inventory.filter((item) => item.activeSeal).length
  const profileStats = new Map<Classification, number[]>()
  for (const item of inventory) {
    if (!item.profile) continue
    const scores = profileStats.get(item.profile.assetClassification) ?? []
    scores.push(item.profile.assetScore)
    profileStats.set(item.profile.assetClassification, scores)
  }

  const farmStats = new Map<string, FarmAccumulator>()
  for (const farm of farms) {
    farmStats.set(farm.id, { equipmentIds: new Set(), profileScores: [], activeSealCount: 0, events: [] })
  }
  for (const item of inventory) {
    const stats = farmStats.get(item.farmId)
    if (!stats) continue
    stats.equipmentIds.add(item.equipmentId)
    if (item.profile) stats.profileScores.push(item.profile.assetScore)
    if (item.activeSeal) stats.activeSealCount += 1
  }
  for (const event of events) {
    const item = inventory.find((row) => row.equipmentId === event.equipmentId)
    const stats = item ? farmStats.get(item.farmId) : undefined
    if (stats) stats.events.push(event)
  }

  const byFarm: AnalystPortfolioOverviewFarm[] = farms.map((farm) => {
    const stats = farmStats.get(farm.id) ?? { equipmentIds: new Set(), profileScores: [], activeSealCount: 0, events: [] }
    const profileCount = stats.profileScores.length
    return {
      farmId: farm.id,
      farmName: farm.name,
      equipmentCount: stats.equipmentIds.size,
      equipmentWithProfileCount: profileCount,
      activeSealCount: stats.activeSealCount,
      inspectionCount: stats.events.length,
      avgRiskScore: average(stats.events.map((event) => event.riskScore)),
      avgAssetScore: average(stats.profileScores),
      coverageRate: percentage(profileCount, stats.equipmentIds.size),
    }
  })

  const profileDistribution = CLASSIFICATIONS.map((classification) => {
    const scores = profileStats.get(classification) ?? []
    return { classification, count: scores.length, averageScore: average(scores) }
  })

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    scope: {
      farmCount: farms.length,
      equipmentCount: inventory.length,
      equipmentWithProfileCount,
      activeSealCount,
    },
    metrics: {
      inspectionCount: events.length,
      avgRiskScore: average(events.map((event) => event.riskScore)),
      pendingReviewCount: events.filter((event) => event.status === 'PENDING_REVIEW').length,
      alertCount: events.filter((event) => event.needsHumanReview || event.riskScore >= 70).length,
      highRiskEquipmentCount: new Set(events.filter((event) => event.riskScore >= 70).map((event) => event.equipmentId)).size,
    },
    coverage: {
      profileRate: percentage(equipmentWithProfileCount, inventory.length),
      sealRate: percentage(activeSealCount, inventory.length),
    },
    evolution: buildEvolution(from, to, inventory, events),
    profileDistribution,
    byFarm,
    attention: buildAttention(inventory, events),
  }
}
