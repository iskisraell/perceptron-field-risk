/**
 * equipment.ts — rotas de equipamentos e perfil do ativo (api-contract §10.1).
 *
 * GET  /api/equipment            — RURAL_USER · SOMPO_REVIEWER · FIELD_OPERATOR · Page<Equipment> (escopo).
 * POST /api/equipment            — RURAL_USER + membership OWNER/ADMIN (banco).
 * POST /api/equipment/batch      — RURAL_USER + OWNER/ADMIN · até 200 ativos numa fazenda · falha parcial por linha.
 * PATCH /api/equipment/:id       — RURAL_USER + OWNER/ADMIN · corrige identificação só enquanto NEEDS_INITIAL_INSPECTION (409 depois).
 * GET  /api/equipment/:id        — detalhe do ativo + resumo do perfil.
 * GET  /api/equipment/:id/inspections — Page<Inspection> do ativo.
 * GET  /api/equipment/:id/profile — perfil do equipamento (ADR-0002) — 404 quando inexistente.
 *
 * Oracle First (S9 / ADR-0005): FR_* via reader/store.
 */

import { Router } from 'express'
import { z } from 'zod'

import { authed, paramString, type AsyncHandler, type CtxRequest } from '../lib/http'
import { parseBody, parseQuery, equipmentListQuerySchema, createEquipmentSchema, createEquipmentBatchSchema, updateEquipmentSchema, paginationQuerySchema, telemetryWindowQuerySchema, uuidSchema } from '../lib/validation'
import { createEquipmentBatch } from '../lib/equipment-batch'
import { updateEquipmentIdentity } from '../lib/equipment-update'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import { serializeEquipment, serializeEquipmentProfile, serializeInspection, serializePage, type EquipmentRow } from '../lib/serialize'
import { inspectionHistoryScope } from '../lib/inspection-history-scope'
import { getOraclePool, oracleTelemetryConfigured } from '../lib/oracle'
import { resolveOracleEquipmentCrosswalk } from '../telemetry/crosswalk'
import { OracleTelemetryReader } from '../telemetry/oracle-reader'
import type { TelemetryAggregate, TelemetryUnavailable } from '../telemetry/contracts'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore, isOracleUniqueViolation } from '../lib/oracle-app-store'

export const equipmentRouter = Router()

/**
 * Batch de ids (perfis / signed-urls): 1..50. Local nesta rota para não alterar o
 * `validation.ts` compartilhado. `.strict()` mantém a política de chave desconhecida → 400.
 */
const batchEquipmentProfileIdsSchema = z.strictObject({
  ids: z.array(uuidSchema).min(1).max(50),
})

/** Requer membership OWNER/ADMIN ativa na organização (Administrar — api-contract §2). */
async function assertOrgAdmin(req: CtxRequest, orgId: string): Promise<void> {
  if (req.ctx.isAdmin) return
  if (req.ctx.userId == null) throw ApiErrors.scopeForbidden('Usuário não sincronizado (S04)', { requestId: req.requestId })

  // Oracle First (ADR-0005/S9): FR_ORG_MEMBERSHIPS via reader.
  const membership = await new OracleAppReader().getMembershipByOrgAndUser(orgId, req.ctx.userId)
  if (!membership || membership.status !== 'ACTIVE' || (membership.role !== 'OWNER' && membership.role !== 'ADMIN')) {
    throw ApiErrors.scopeForbidden('Requer membership OWNER/ADMIN na organização da fazenda', { requestId: req.requestId })
  }
}

// ---------------------------------------------------------------------------
// GET /api/equipment
// ---------------------------------------------------------------------------

export const listEquipmentHandler: AsyncHandler = async (req, res) => {
  const query = parseQuery(equipmentListQuerySchema, req.query, req.requestId)
  const reader = new OracleAppReader()
  const result = await reader.listEquipment({
    farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
    farmId: query.farmId,
    status: query.status,
    q: query.q,
    userId: req.ctx.role === 'RURAL_USER' ? req.ctx.userId ?? undefined : undefined,
    page: query.page,
    pageSize: query.pageSize,
  })
  res.status(200).json(serializePage(result.rows.map(({ equipment, myInspectionCount, latestLateralEvidenceId }) => serializeEquipment(equipment as never, { myInspectionCount, latestLateralEvidenceId })), query.page, query.pageSize, result.total))
}

equipmentRouter.get('/', ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], listEquipmentHandler))

// ---------------------------------------------------------------------------
// POST /api/equipment/profiles — perfis em lote (1..50), reusa o serializer singular
// ---------------------------------------------------------------------------

/**
 * Batch de perfis do ativo (ADR-0002): evita 1 GET /:id/profile por equipamento na lista.
 * Mesma regra de escopo do endpoint singular (`ctx.farmIds`); ids fora do escopo,
 * inexistentes ou sem perfil são omitidos silenciosamente. Queries em lote (IN).
 */
export const equipmentProfilesBatchHandler: AsyncHandler = async (req, res) => {
  const body = parseBody(batchEquipmentProfileIdsSchema, req.body, req.requestId)
  const reader = new OracleAppReader()

  const equipmentRows = await reader.listEquipmentByIds(body.ids)
  const scoped = req.ctx.isAdmin
    ? equipmentRows
    : equipmentRows.filter((row) => row.currentFarmId != null && req.ctx.farmIds.includes(row.currentFarmId))

  const profileIds = [...new Set(scoped.map((row) => row.currentProfileId).filter((id): id is string => id != null))]
  const profiles = await reader.listProfilesByIds(profileIds)
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]))

  const sealIds = [...new Set(scoped.map((row) => row.currentSealId).filter((id): id is string => id != null))]
  const seals = await reader.listSealsByIds(sealIds)
  const sealById = new Map(seals.map((seal) => [seal.id, seal]))

  const profilesByEquipment: Record<string, unknown> = {}
  for (const row of scoped) {
    if (!row.currentProfileId) continue
    const profile = profileById.get(row.currentProfileId)
    if (!profile) continue
    const currentSeal = row.currentSealId ? sealById.get(row.currentSealId) ?? null : null
    profilesByEquipment[row.id] = serializeEquipmentProfile(profile as never, { currentSeal: currentSeal as never })
  }

  res.status(200).json({ profiles: profilesByEquipment })
}

equipmentRouter.post(
  '/profiles',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], equipmentProfilesBatchHandler),
)

// ---------------------------------------------------------------------------
// POST /api/equipment — cria ativo (catálogo), serial UNIQUE → 409
// ---------------------------------------------------------------------------

equipmentRouter.post(
  '/',
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(createEquipmentSchema, req.body, req.requestId)

    // Oracle First (ADR-0005/S9): FR_FARMS + FR_EQUIPMENT via reader/store.
    const reader = new OracleAppReader()
    const farm = await reader.getFarm(body.currentFarmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    await assertOrgAdmin(req, farm.organizationId)

    const store = new OracleAppStore()
    const id = uuidv7()
    let created = false
    try {
      await store.withTransaction(async (tx) => {
        await store.createEquipment(tx, {
          id,
          organizationId: farm.organizationId,
          currentFarmId: body.currentFarmId,
          name: body.name,
          type: body.type ?? 'TRATOR',
          make: body.make,
          model: body.model,
          serialNumber: body.serialNumber,
          fabricationYear: body.fabricationYear ?? new Date().getFullYear(),
          totalOperatingHours: body.totalOperatingHours ?? null,
          operationModeDefault: body.operationModeDefault ?? 'CAMPO',
          status: 'NEEDS_INITIAL_INSPECTION',
        })
      })
      created = true
    } catch (err) {
      // Serial UNIQUE → 409 (mesma semântica do Postgres).
      if (isOracleUniqueViolation(err)) {
        throw ApiErrors.stateConflict('Serial já cadastrado', [{ field: 'serialNumber', issue: 'serial_number UNIQUE' }], { requestId: req.requestId })
      }
      throw err
    }

    const row = await reader.getEquipment(id)
    if (!row) throw ApiErrors.internal('Falha ao carregar equipamento criado', { requestId: req.requestId })
    res.status(201).json(serializeEquipment(row as never))
  }),
)

// ---------------------------------------------------------------------------
// POST /api/equipment/batch — cadastro em lote (onboarding: loop e planilha)
// Falha parcial por linha: 200 com `results[]`; só o envelope inválido vira 400.
// ---------------------------------------------------------------------------

equipmentRouter.post(
  '/batch',
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(createEquipmentBatchSchema, req.body, req.requestId)

    const farm = await new OracleAppReader().getFarm(body.farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    await assertOrgAdmin(req, farm.organizationId)

    const result = await createEquipmentBatch(
      {
        store: new OracleAppStore(),
        newId: uuidv7,
        onUnexpectedError: (index, err) =>
          console.error('[equipment-batch] falha inesperada', {
            requestId: req.requestId,
            index,
            error: err instanceof Error ? err.message : String(err),
          }),
      },
      { id: farm.id, organizationId: farm.organizationId },
      body.items,
    )
    res.status(200).json(result)
  }),
)

// ---------------------------------------------------------------------------
// Acesso a um ativo (escopo)
// ---------------------------------------------------------------------------

async function loadEquipmentScoped(req: CtxRequest, equipmentId: string): Promise<EquipmentRow> {
  const row = await new OracleAppReader().getEquipment(equipmentId)
  if (!row) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })
  if (!req.ctx.isAdmin && !req.ctx.farmIds.includes(row.currentFarmId ?? '')) {
    throw ApiErrors.scopeForbidden('Equipamento fora do escopo', { requestId: req.requestId })
  }
  return row as never
}

// ---------------------------------------------------------------------------
// GET /api/equipment/:id
// ---------------------------------------------------------------------------

equipmentRouter.get(
  '/:id',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], async (req, res) => {
    const row = await loadEquipmentScoped(req, paramString(req, 'id'))
    const count = req.ctx.role === 'RURAL_USER' && req.ctx.userId
      ? await new OracleAppReader().countOperatorInspections(row.id, req.ctx.userId)
      : 0
    res.status(200).json(serializeEquipment(row, { myInspectionCount: count }))
  }),
)

// ---------------------------------------------------------------------------
// PATCH /api/equipment/:id — corrige identificação enquanto não há vistoria
// ---------------------------------------------------------------------------

equipmentRouter.patch(
  '/:id',
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(updateEquipmentSchema, req.body, req.requestId)
    const row = await loadEquipmentScoped(req, paramString(req, 'id'))
    await assertOrgAdmin(req, row.organizationId)

    const outcome = await updateEquipmentIdentity(new OracleAppStore(), row, body)
    if (outcome === 'DUPLICATE_SERIAL') {
      throw ApiErrors.stateConflict('Serial já cadastrado', [{ field: 'serialNumber', issue: 'serial_number UNIQUE' }], { requestId: req.requestId })
    }
    if (outcome === 'LOCKED') {
      throw ApiErrors.stateConflict('Este equipamento já tem vistoria; os dados de identificação não podem mais ser editados', undefined, { requestId: req.requestId })
    }

    const updated = await new OracleAppReader().getEquipment(row.id)
    if (!updated) throw ApiErrors.internal('Falha ao carregar equipamento atualizado', { requestId: req.requestId })
    res.status(200).json(serializeEquipment(updated as never))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/equipment/:id/inspections
// ---------------------------------------------------------------------------

equipmentRouter.get(
  '/:id/inspections',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], async (req, res) => {
    const page = parseQuery(paginationQuerySchema, req.query, req.requestId)
    const equipmentId = paramString(req, 'id')
    await loadEquipmentScoped(req, equipmentId)
    const scope = inspectionHistoryScope(req.ctx)
    const result = await new OracleAppReader().listInspections({
      equipmentId,
      operatorId: scope.kind === 'operator-owned' ? scope.operatorId : undefined,
      page: page.page,
      pageSize: page.pageSize,
    })
    res.status(200).json(serializePage(result.rows.map((row) => serializeInspection(row as never)), page.page, page.pageSize, result.total ?? result.rows.length))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/equipment/:id/telemetry — contexto Oracle read-only, com proveniência
// ---------------------------------------------------------------------------

equipmentRouter.get(
  '/:id/telemetry',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], async (req, res) => {
    const equipmentId = paramString(req, 'id')
    await loadEquipmentScoped(req, equipmentId)
    const query = parseQuery(telemetryWindowQuerySchema, req.query, req.requestId)
    const to = query.to ?? new Date().toISOString()
    const from = query.from ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
    const crosswalk = resolveOracleEquipmentCrosswalk(equipmentId)

    if (!crosswalk || crosswalk.status !== 'CONFIRMED') {
      const response: TelemetryUnavailable = {
        available: false,
        status: 'MAPPING_PENDING',
        message: 'Telemetria Oracle aguardando vínculo confirmado com este equipamento.',
        provenance: {
          source: 'oracle_legacy_telemetry',
          mappingStatus: crosswalk?.status ?? 'PENDING',
          geographicGranularity: 'ROUTE_AGGREGATE',
        },
      }
      res.status(200).json(response)
      return
    }

    if (!oracleTelemetryConfigured()) {
      const response: TelemetryUnavailable = {
        available: false,
        status: 'SOURCE_UNAVAILABLE',
        message: 'Fonte Oracle não configurada neste ambiente.',
        provenance: {
          source: 'oracle_legacy_telemetry',
          mappingStatus: crosswalk.status,
          geographicGranularity: 'ROUTE_AGGREGATE',
        },
      }
      res.status(200).json(response)
      return
    }

    let aggregate: TelemetryAggregate | null
    try {
      const reader = new OracleTelemetryReader(async () => (await getOraclePool()).getConnection())
      aggregate = await reader.readAggregate({ crosswalk, from, to, limit: 1 })
    } catch (error) {
      console.error('[telemetry] leitura Oracle indisponível', {
        requestId: req.requestId,
        equipmentId,
        error: error instanceof Error ? error.message : String(error),
      })
      const response: TelemetryUnavailable = {
        available: false,
        status: 'SOURCE_UNAVAILABLE',
        message: 'A fonte Oracle está temporariamente indisponível.',
        provenance: {
          source: 'oracle_legacy_telemetry',
          mappingStatus: crosswalk.status,
          geographicGranularity: 'ROUTE_AGGREGATE',
        },
      }
      res.status(200).json(response)
      return
    }
    if (!aggregate) {
      const response: TelemetryUnavailable = {
        available: false,
        status: 'NO_DATA',
        message: 'Não há dados de telemetria Oracle para a janela solicitada.',
        provenance: {
          source: 'oracle_legacy_telemetry',
          mappingStatus: crosswalk.status,
          geographicGranularity: 'ROUTE_AGGREGATE',
        },
      }
      res.status(200).json(response)
      return
    }

    res.status(200).json({ available: true, aggregate })
  }),
)

// ---------------------------------------------------------------------------
// GET /api/equipment/:id/profile — veredito do ativo (ADR-0002)
// ---------------------------------------------------------------------------

equipmentRouter.get(
  '/:id/profile',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR'], async (req, res) => {
    const row = await loadEquipmentScoped(req, paramString(req, 'id'))
    if (!row.currentProfileId) throw ApiErrors.notFound('Perfil do equipamento ainda não gerado (sem vistorias fechadas com snapshot)', { requestId: req.requestId })
    const reader = new OracleAppReader()
    const profile = await reader.getProfile(row.currentProfileId)
    if (!profile) throw ApiErrors.notFound('Perfil do equipamento não encontrado', { requestId: req.requestId })
    const currentSeal = row.currentSealId ? await reader.getSeal(row.currentSealId) : null
    res.status(200).json(serializeEquipmentProfile(profile as never, { currentSeal: currentSeal as never }))
  }),
)
