/**
 * analytics.ts — rotas de analytics (P0.3): calendário, resumo, evolução da frota e do ativo,
 * vencimentos de selo e portfólio do analista. Tudo escopado por `ctx.farmIds`
 * (cross-tenant) e as agregações vêm do BANCO (score_snapshots / equipment_profiles) —
 * o frontend NUNCA recalcula risco.
 *
 * GET /api/analytics/calendar          — Page<CalendarEvent> por período (occurredAt, C4).
 * GET /api/analytics/summary           — totais + avg riskScore de score_snapshots.
 * GET /api/analytics/fleet/evolution   — média mensal da frota + outliers por ponto.
 * GET /api/analytics/equipment/:id/evolution — série temporal do perfil do ativo.
 * GET /api/analytics/seals-expiring    — selos ACTIVE com valid_until em N dias.
 * GET /api/analytics/portfolio         — agregação por farm/equip + distribuição (analista).
 *
 * Oracle First (S9 / ADR-0005): agregações via OracleAppReader (FR_*).
 */

import { Router } from 'express'

import { authed, paramString, type CtxRequest } from '../lib/http'
import {
  calendarPeriodQuerySchema,
  analyticsSummaryQuerySchema,
  sealsExpiringQuerySchema,
  reviewerPortfolioQuerySchema,
  reviewerPortfolioOverviewQuerySchema,
  parseQuery,
} from '../lib/validation'
import { ApiErrors } from '../types/errors'
import { serializePage, serializeCalendarEvent } from '../lib/serialize'
import type {
  CalendarEvent,
  AnalystPortfolio,
  AnalyticsSummary,
  Classification,
  EquipmentEvolution,
  FleetEvolution,
  FleetEvolutionDriver,
  FleetEvolutionPoint,
  ExpiringSeal,
  InspectionStatus,
  SealStatus,
  Trend,
  AnalystPortfolioOverview,
} from '../types/contracts'
import { OracleAppReader } from '../lib/oracle-app-reader'
import {
  buildAnalystPortfolioOverview,
  type PortfolioOverviewEvent,
  type PortfolioOverviewFarm,
  type PortfolioOverviewInventory,
} from '../lib/portfolio-overview'

export const analyticsRouter = Router()

const ALL_CLASSIFICATIONS: Classification[] = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO']

function maskSerial(serial: string): string {
  if (serial.length <= 4) return '****'
  return `${serial.slice(0, 4)}****${serial.slice(-2)}`
}

function oracleRiskRange(value: string | undefined): [number, number] | undefined {
  if (!value) return undefined
  const [min, max] = value.split('-').map(Number)
  return Number.isFinite(min) && Number.isFinite(max) ? [min, max] : undefined
}

function roundAverage(values: number[]): number | null {
  return values.length > 0 ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null
}

type FleetPointRow = {
  at: Date
  averageRiskScore: number | null
  equipmentCount: number
  inspectionCount: number
}

type FleetDriverRow = {
  at: Date
  equipmentId: string
  make: string
  model: string
  averageRiskScore: number | null
  inspectionCount: number
}

function monthKey(value: Date): string {
  return value.toISOString().slice(0, 7)
}

function monthStart(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1))
}

function composeFleetEvolution(
  from: Date,
  to: Date,
  pointRows: FleetPointRow[],
  driverRows: FleetDriverRow[],
  equipmentCount: number,
  inspectionCount: number,
): FleetEvolution {
  const driversByMonth = new Map<string, FleetDriverRow[]>()
  for (const row of driverRows) {
    const key = monthKey(row.at)
    const rows = driversByMonth.get(key) ?? []
    rows.push(row)
    driversByMonth.set(key, rows)
  }

  const points: FleetEvolutionPoint[] = pointRows
    .filter((row): row is FleetPointRow & { averageRiskScore: number } => row.averageRiskScore != null)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((row) => {
      const monthDrivers = (driversByMonth.get(monthKey(row.at)) ?? [])
        .filter((driver): driver is FleetDriverRow & { averageRiskScore: number } => driver.averageRiskScore != null)
      const mean = roundAverage(monthDrivers.map((driver) => driver.averageRiskScore)) ?? row.averageRiskScore
      const outliers: FleetEvolutionDriver[] = monthDrivers
        .map((driver) => {
          const deltaFromMean = driver.averageRiskScore - mean
          return {
            equipmentId: driver.equipmentId,
            make: driver.make,
            model: driver.model,
            averageRiskScore: driver.averageRiskScore,
            deltaFromMean,
            direction: deltaFromMean >= 0 ? 'ABOVE' as const : 'BELOW' as const,
            inspectionCount: driver.inspectionCount,
          }
        })
        .sort((a, b) => Math.abs(b.deltaFromMean) - Math.abs(a.deltaFromMean))
        .slice(0, 5)

      return {
        at: monthStart(row.at).toISOString(),
        averageRiskScore: mean,
        equipmentCount: row.equipmentCount,
        inspectionCount: row.inspectionCount,
        outliers,
      }
    })

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    averageRiskScore: roundAverage(driverRows.filter((row): row is FleetDriverRow & { averageRiskScore: number } => row.averageRiskScore != null).map((row) => row.averageRiskScore)),
    equipmentCount,
    inspectionCount,
    points,
  }
}

function portfolioOverviewPeriod(query: { from?: string; to?: string }): { from: Date; to: Date } {
  const now = new Date()
  return {
    from: query.from ? new Date(query.from) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1)),
    to: query.to ? new Date(query.to) : now,
  }
}

function emptyPortfolioOverview(from: Date, to: Date): AnalystPortfolioOverview {
  return buildAnalystPortfolioOverview({ from, to, farms: [], inventory: [], events: [] })
}

// ---------------------------------------------------------------------------
// GET /api/analytics/calendar — Page<CalendarEvent> por occurredAt (C4)
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/calendar',
  ...authed(['SOMPO_REVIEWER', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(calendarPeriodQuerySchema, req.query, req.requestId)
    const scored = await new OracleAppReader().listScoredInspections({
      farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
      farmId: query.farmId,
      equipmentId: query.equipmentId,
      from: new Date(query.from),
      to: new Date(query.to),
    })
    scored.sort((a, b) => b.inspection.occurredAt.getTime() - a.inspection.occurredAt.getTime())
    const events = scored.map(({ inspection, snapshot }) => serializeCalendarEvent({ inspection: inspection as never, snapshot: snapshot as never }))
    const offset = (query.page - 1) * query.pageSize
    res.status(200).json(serializePage(events.slice(offset, offset + query.pageSize), query.page, query.pageSize, events.length))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/analytics/summary — totais + avg riskScore de score_snapshots
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/summary',
  ...authed(['SOMPO_REVIEWER', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(analyticsSummaryQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()
    const scored = await reader.listScoredInspections({
      farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
      farmId: query.farmId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    })
    const activeSeals = await reader.listActiveSeals(req.ctx.isAdmin ? undefined : req.ctx.farmIds, query.farmId)
    const byClassification: Record<Classification, number> = { BAIXO: 0, MODERADO: 0, ALTO: 0, CRITICO: 0 }
    const byFarm = new Map<string, number[]>()
    const byEquipment = new Map<string, number[]>()
    for (const row of scored) {
      const classification = row.snapshot.classification as Classification
      if (classification in byClassification) byClassification[classification] += 1
      const farmValues = byFarm.get(row.inspection.farmId) ?? []; farmValues.push(row.snapshot.riskScore); byFarm.set(row.inspection.farmId, farmValues)
      const equipmentValues = byEquipment.get(row.inspection.equipmentId) ?? []; equipmentValues.push(row.snapshot.riskScore); byEquipment.set(row.inspection.equipmentId, equipmentValues)
    }
    const avgClassification = scored.length > 0
      ? (() => { const mean = (byClassification.MODERADO + byClassification.ALTO * 2 + byClassification.CRITICO * 3) / scored.length; return mean < 0.5 ? 'BAIXO' : mean < 1.5 ? 'MODERADO' : mean < 2.5 ? 'ALTO' : 'CRITICO' })()
      : null
    const body: AnalyticsSummary = {
      period: { from: query.from ?? '', to: query.to ?? '' },
      totalInspections: scored.length,
      activeSeals: activeSeals.length,
      avgRiskScore: roundAverage(scored.map((row) => row.snapshot.riskScore)),
      avgClassification,
      byClassification,
      byFarm: [...byFarm.entries()].map(([farmId, values]) => ({ farmId, count: values.length, avgRiskScore: roundAverage(values) })),
      byEquipment: [...byEquipment.entries()].map(([equipmentId, values]) => ({ equipmentId, count: values.length, avgRiskScore: roundAverage(values) })),
    }
    res.status(200).json(body)
  }),
)

// ---------------------------------------------------------------------------
// GET /api/analytics/fleet/evolution — média mensal da frota + outliers
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/fleet/evolution',
  ...authed(['SOMPO_REVIEWER', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(analyticsSummaryQuerySchema, req.query, req.requestId)
    const now = new Date()
    const from = query.from
      ? new Date(query.from)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1))
    const to = query.to ? new Date(query.to) : now

    const scored = await new OracleAppReader().listScoredInspections({
      farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
      farmId: query.farmId,
      from,
      to,
    })
    const pointMap = new Map<string, { scores: number[]; equipmentIds: Set<string>; drivers: Map<string, FleetDriverRow> }>()

    for (const row of scored) {
      const at = monthStart(row.inspection.occurredAt)
      const key = monthKey(at)
      const point = pointMap.get(key) ?? { scores: [], equipmentIds: new Set<string>(), drivers: new Map<string, FleetDriverRow>() }
      point.scores.push(row.snapshot.riskScore)
      point.equipmentIds.add(row.equipment.id)

      const driver = point.drivers.get(row.equipment.id)
      if (driver && driver.averageRiskScore != null) {
        driver.averageRiskScore = ((driver.averageRiskScore * driver.inspectionCount) + row.snapshot.riskScore) / (driver.inspectionCount + 1)
        driver.inspectionCount += 1
      } else {
        point.drivers.set(row.equipment.id, {
          at,
          equipmentId: row.equipment.id,
          make: row.equipment.make,
          model: row.equipment.model,
          averageRiskScore: row.snapshot.riskScore,
          inspectionCount: 1,
        })
      }
      pointMap.set(key, point)
    }

    const pointRows: FleetPointRow[] = [...pointMap.entries()].map(([key, point]) => ({
      at: new Date(`${key}-01T00:00:00.000Z`),
      averageRiskScore: roundAverage(point.scores),
      equipmentCount: point.equipmentIds.size,
      inspectionCount: point.scores.length,
    }))
    const driverRows = [...pointMap.values()].flatMap((point) => [...point.drivers.values()])
    res.status(200).json(composeFleetEvolution(from, to, pointRows, driverRows, new Set(scored.map((row) => row.equipment.id)).size, scored.length))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/analytics/equipment/:id/evolution — série temporal do perfil do ativo
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/equipment/:id/evolution',
  ...authed(['SOMPO_REVIEWER', 'RURAL_USER'], async (req, res) => {
    const equipmentId = paramString(req, 'id')
    const reader = new OracleAppReader()
    const equipment = await reader.getEquipment(equipmentId)
    if (!equipment) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })
    if (!req.ctx.isAdmin && !req.ctx.farmIds.includes(equipment.currentFarmId ?? '')) throw ApiErrors.scopeForbidden('Equipamento fora do escopo', { requestId: req.requestId })
    const profiles = await reader.listProfiles(equipmentId)
    const current = profiles.find((profile) => profile.supersededBy == null) ?? profiles[0]
    res.status(200).json({
      equipmentId,
      current: current ? { assetScore: current.assetScore, assetClassification: current.assetClassification as Classification, trend: current.trend as Trend } : undefined,
      points: profiles.map((profile) => ({ at: profile.createdAt.toISOString(), assetScore: profile.assetScore, assetClassification: profile.assetClassification as Classification, trend: profile.trend as Trend, sealEligible: profile.sealEligible })),
    } satisfies EquipmentEvolution)
  }),
)

// ---------------------------------------------------------------------------
// GET /api/analytics/seals-expiring?days=N — selos ACTIVE prestes a expirar
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/seals-expiring',
  ...authed(['SOMPO_REVIEWER', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(sealsExpiringQuerySchema, req.query, req.requestId)
    const now = new Date()
    const horizon = new Date(now.getTime() + query.days * 24 * 60 * 60 * 1000)
    const rows = await new OracleAppReader().listExpiringSeals(req.ctx.isAdmin ? undefined : req.ctx.farmIds, horizon, query.farmId)
    res.status(200).json(rows.map(({ seal, equipment }) => ({
      sealId: seal.id,
      equipmentId: equipment.id,
      make: equipment.make,
      model: equipment.model,
      serialMasked: maskSerial(equipment.serialNumber),
      validUntil: seal.validUntil!.toISOString(),
      daysToExpiry: Math.max(0, Math.ceil((seal.validUntil!.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))),
    } satisfies ExpiringSeal)))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/analytics/portfolio — agregação por farm/equip + distribuição (analista)
// ---------------------------------------------------------------------------

analyticsRouter.get(
  '/portfolio/overview',
  ...authed(['SOMPO_REVIEWER'], async (req, res) => {
    const query = parseQuery(reviewerPortfolioOverviewQuerySchema, req.query, req.requestId)
    const { from, to } = portfolioOverviewPeriod(query)

    // Analista sem assignment → visão vazia, sem vazar dados de outro escopo.
    if (!req.ctx.isAdmin && req.ctx.farmIds.length === 0) {
      res.status(200).json(emptyPortfolioOverview(from, to))
      return
    }

    if (query.farmId && !req.ctx.isAdmin && !req.ctx.farmIds.includes(query.farmId)) {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const scopedFarmIds = query.farmId ? [query.farmId] : req.ctx.isAdmin ? undefined : req.ctx.farmIds
    const reader = new OracleAppReader()
    const [equipmentPage, farmPage, scored] = await Promise.all([
      reader.listEquipment({ farmIds: scopedFarmIds, farmId: query.farmId, page: 1, pageSize: 10000 }),
      reader.listFarms({ farmIds: scopedFarmIds, page: 1, pageSize: 10000 }),
      reader.listScoredInspections({ farmIds: scopedFarmIds, farmId: query.farmId, operationMode: query.operationMode, from, to }),
    ])
    const profileIds = equipmentPage.rows
      .map(({ equipment }) => equipment.currentProfileId)
      .filter((id): id is string => Boolean(id))
    const [profiles, activeSeals] = await Promise.all([
      reader.listProfilesByIds(profileIds),
      reader.listActiveSeals(scopedFarmIds, query.farmId),
    ])
    const farmMap = new Map(farmPage.rows.map((farm) => [farm.id, farm]))
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]))
    const sealIds = new Set(activeSeals.map((seal) => seal.equipmentId))
    const inventory: PortfolioOverviewInventory[] = equipmentPage.rows.flatMap(({ equipment }) => {
      const farmId = equipment.currentFarmId
      const farm = farmId ? farmMap.get(farmId) : undefined
      if (!farm || !farmId) return []
      const profile = equipment.currentProfileId ? profileMap.get(equipment.currentProfileId) : undefined
      return [{
        equipmentId: equipment.id,
        farmId,
        farmName: farm.name,
        make: equipment.make,
        model: equipment.model,
        profile: profile
          ? {
              assetScore: profile.assetScore,
              assetClassification: profile.assetClassification as Classification,
              trend: profile.trend as Trend,
            }
          : null,
        activeSeal: sealIds.has(equipment.id),
      }]
    })
    const events: PortfolioOverviewEvent[] = scored.map((row) => ({
      equipmentId: row.equipment.id,
      occurredAt: row.inspection.occurredAt,
      riskScore: row.snapshot.riskScore,
      classification: row.snapshot.classification as Classification,
      status: row.inspection.status as InspectionStatus,
      needsHumanReview: row.snapshot.needsHumanReview,
      divergenceCount: Array.isArray(row.snapshot.divergence) ? row.snapshot.divergence.length : 0,
    }))
    const farms: PortfolioOverviewFarm[] = farmPage.rows.map((farm) => ({ id: farm.id, name: farm.name }))
    res.status(200).json(buildAnalystPortfolioOverview({ from, to, farms, inventory, events }))
  }),
)

analyticsRouter.get(
  '/portfolio',
  ...authed(['SOMPO_REVIEWER'], async (req, res) => {
    const query = parseQuery(reviewerPortfolioQuerySchema, req.query, req.requestId)
    if (req.ctx.farmIds.length === 0) {
      res.status(200).json({ summary: { equipmentCount: 0, inspectionCount: 0, avgRiskScore: null, activeSeals: 0, pendingReviewCount: 0, alertCount: 0, highRiskEquipmentCount: 0, equipmentWithProfileCount: 0 }, byFarm: [], distribution: [], byEquipment: [] } satisfies AnalystPortfolio)
      return
    }
    const scored = await new OracleAppReader().listScoredInspections({
      farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
      farmId: query.farmId,
      operationMode: query.operationMode,
      riskRange: oracleRiskRange(query.riskRange),
      q: query.q,
    })
    const equipmentGroups = new Map<string, typeof scored>()
    const farmGroups = new Map<string, typeof scored>()
    const distribution = new Map<Classification, number>()
    for (const row of scored) {
      const eqRows = equipmentGroups.get(row.equipment.id) ?? []; eqRows.push(row); equipmentGroups.set(row.equipment.id, eqRows)
      const farmRows = farmGroups.get(row.farm.id) ?? []; farmRows.push(row); farmGroups.set(row.farm.id, farmRows)
      const classification = row.snapshot.classification as Classification; distribution.set(classification, (distribution.get(classification) ?? 0) + 1)
    }
    const activeSeals = [...equipmentGroups.values()].filter((rows) => rows.some((row) => row.activeSeal != null)).length
    const byEquipment = [...equipmentGroups.entries()].map(([equipmentId, rows]) => {
      const latest = [...rows].sort((a, b) => {
        const dateDiff = b.inspection.occurredAt.getTime() - a.inspection.occurredAt.getTime()
        return dateDiff || b.inspection.id.localeCompare(a.inspection.id)
      })[0]
      const first = rows[0]
      const activeSeal = rows.find((row) => row.activeSeal)?.activeSeal ?? null
      return {
        equipmentId,
        farmId: first.equipment.currentFarmId ?? first.farm.id,
        farmName: first.farm.name,
        make: first.equipment.make,
        model: first.equipment.model,
        serialMasked: maskSerial(first.equipment.serialNumber),
        inspectionCount: rows.length,
        pendingReviewCount: rows.filter((row) => row.inspection.status === 'PENDING_REVIEW').length,
        highRiskInspectionCount: rows.filter((row) => row.snapshot.riskScore >= 70).length,
        divergenceCount: rows.filter((row) => Array.isArray(row.snapshot.divergence) && row.snapshot.divergence.length > 0).length,
        avgRiskScore: roundAverage(rows.map((row) => row.snapshot.riskScore)),
        latestInspectionAt: latest?.inspection.occurredAt.toISOString() ?? null,
        latestRiskScore: latest?.snapshot.riskScore ?? null,
        latestClassification: latest?.snapshot.classification as Classification | null,
        latestStatus: latest?.inspection.status as InspectionStatus | null,
        assetScore: first.profile?.assetScore ?? null,
        assetClassification: first.profile?.assetClassification as Classification | null ?? null,
        trend: first.profile?.trend as Trend | null ?? null,
        sealStatus: activeSeal?.status as SealStatus | null ?? null,
        sealValidUntil: activeSeal?.validUntil?.toISOString() ?? null,
      }
    })
    byEquipment.sort((a, b) => b.pendingReviewCount - a.pendingReviewCount || b.highRiskInspectionCount - a.highRiskInspectionCount || (b.latestRiskScore ?? -1) - (a.latestRiskScore ?? -1))
    const body: AnalystPortfolio = {
      summary: {
        equipmentCount: equipmentGroups.size,
        inspectionCount: scored.length,
        avgRiskScore: roundAverage(scored.map((row) => row.snapshot.riskScore)),
        activeSeals,
        pendingReviewCount: scored.filter((row) => row.inspection.status === 'PENDING_REVIEW').length,
        alertCount: scored.filter((row) => row.snapshot.needsHumanReview || row.snapshot.riskScore >= 70).length,
        highRiskEquipmentCount: byEquipment.filter((row) => row.highRiskInspectionCount > 0).length,
        equipmentWithProfileCount: byEquipment.filter((row) => row.assetScore != null).length,
      },
      byFarm: [...farmGroups.entries()].map(([farmId, rows]) => ({ farmId, farmName: rows[0].farm.name, equipmentCount: new Set(rows.map((row) => row.equipment.id)).size, inspectionCount: rows.length, avgRiskScore: roundAverage(rows.map((row) => row.snapshot.riskScore)) })),
      distribution: ALL_CLASSIFICATIONS.map((classification) => ({ classification, count: distribution.get(classification) ?? 0 })).filter((row) => row.count > 0),
      byEquipment,
    }
    res.status(200).json(body)
  }),
)