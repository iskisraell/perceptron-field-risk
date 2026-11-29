/**
 * operations.ts — rotas do domínio de operação de campo (ADR-0005 / S3–S4).
 *
 * Oracle-first: TODAS as rotas leem/escrevem `FR_*` via `OracleAppReader`/`OracleAppStore`.
 *
 * Escopo por linha via `req.ctx.farmIds` (RURAL_USER/FIELD_OPERATOR); o revisor não usa
 * estas rotas. FIELD_OPERATOR também enxerga as operações/leituras das quais é operador.
 *
 * Ciclo de estado: START_PENDING → ACTIVE ⇄ PAUSED → FINISHED | CANCELLED.
 * Cada transição registra um evento append-only em FR_OPERATION_EVENTS.
 */

import { Router } from 'express'
import type { Response } from 'express'
import { z } from 'zod'

import { authed, paramString, type CtxRequest } from '../lib/http'
import { parseBody, parseQuery, paginationQuerySchema, uuidSchema } from '../lib/validation'
import { serializePage } from '../lib/serialize'
import { ApiErrors } from '../types/errors'
import { OracleAppReader } from '../lib/oracle-app-reader'
import type { OracleOperationRow, OracleOperationEventRow, OracleMeterReadingRow } from '../lib/oracle-app-reader'
import { OracleAppStore, runIdempotentOracle } from '../lib/oracle-app-store'
import { getOracleAppConnection } from '../lib/oracle-transaction'
import { getIdempotencyKey, hashBody } from '../lib/idempotency-shared'
import { uuidv7 } from '../lib/uuid'
import { serializeAlert } from './alerts'
import type { MeterReadingSource, Operation, OperationEvent, MeterReading, OperationEventType, OperationStatus } from '../types/contracts'

export const operationsRouter = Router()

// ---------------------------------------------------------------------------
// Schemas Zod (Oracle-first; Postgres não implementado)
// ---------------------------------------------------------------------------

const createOperationSchema = z.strictObject({
  farmId: uuidSchema,
  equipmentId: uuidSchema,
  openingInspectionId: uuidSchema.optional(),
})

const startOperationSchema = createOperationSchema

const finishOperationSchema = z.strictObject({
  finalMeterReading: z.number().min(0).optional(),
})

const createMeterReadingSchema = z.strictObject({
  equipmentId: uuidSchema,
  valueHours: z.number().min(0),
  capturedAt: z.string().datetime({ offset: true }),
  source: z
    .enum(['APP_CAPTURED', 'TELEMETRY_REAL_ANONYMIZED_EXTERNAL', 'SYNTHETIC_REPLAY', 'DERIVED_SESSION_TIME'])
    .optional(),
  operationId: uuidSchema.optional(),
  quality: z.string().max(20).optional(),
  isEstimated: z.boolean().optional(),
})

const operationsListQuerySchema = paginationQuerySchema.extend({
  farmId: uuidSchema.optional(),
  equipmentId: uuidSchema.optional(),
  status: z.enum(['START_PENDING', 'ACTIVE', 'PAUSED', 'FINISHED', 'CANCELLED']).optional(),
})

const meterReadingsListQuerySchema = paginationQuerySchema.extend({
  equipmentId: uuidSchema.optional(),
  operationId: uuidSchema.optional(),
})

// ---------------------------------------------------------------------------
// Escopo por linha
// ---------------------------------------------------------------------------

function assertOperationInScope(req: CtxRequest, operation: { farmId: string; operatorId: string }): void {
  const inFarm = req.ctx.farmIds.includes(operation.farmId)
  const isOperator = req.ctx.role === 'FIELD_OPERATOR' && req.ctx.userId != null && operation.operatorId === req.ctx.userId
  if (!inFarm && !isOperator) {
    throw ApiErrors.scopeForbidden('Operação fora do escopo do usuário', { requestId: req.requestId })
  }
}

async function loadScopedOperation(reader: OracleAppReader, operationId: string, req: CtxRequest): Promise<OracleOperationRow> {
  const detail = await reader.getOperation(operationId)
  if (!detail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
  assertOperationInScope(req, detail.operation)
  return detail.operation
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------

function serializeOperationEvent(event: OracleOperationEventRow): OperationEvent {
  return {
    id: event.id,
    operationId: event.operationId,
    eventType: event.eventType as OperationEventType,
    occurredAt: event.occurredAt.toISOString(),
    requestId: event.requestId ?? null,
  }
}

function serializeOperation(
  operation: OracleOperationRow,
  extras: {
    equipment?: { id: string; make: string; model: string; serialNumber: string } | null
    farmName?: string | null
    events?: OperationEvent[]
    latestMeterReading?: { valueHours: number; capturedAt: Date } | null
  } = {},
): Operation {
  return {
    id: operation.id,
    organizationId: operation.organizationId,
    farmId: operation.farmId,
    farmName: extras.farmName ?? undefined,
    equipmentId: operation.equipmentId,
    equipment: extras.equipment ?? undefined,
    operatorId: operation.operatorId,
    openingInspectionId: operation.openingInspectionId,
    status: operation.status as OperationStatus,
    startedAt: operation.startedAt?.toISOString() ?? null,
    pausedAt: operation.pausedAt?.toISOString() ?? null,
    resumedAt: operation.resumedAt?.toISOString() ?? null,
    finishedAt: operation.finishedAt?.toISOString() ?? null,
    cancelledAt: operation.cancelledAt?.toISOString() ?? null,
    finalMeterReading: operation.finalMeterReading,
    createdAt: operation.createdAt.toISOString(),
    updatedAt: operation.updatedAt.toISOString(),
    ...(extras.events ? { events: extras.events } : {}),
    ...(extras.latestMeterReading !== undefined
      ? {
          latestMeterReading: extras.latestMeterReading
            ? { valueHours: extras.latestMeterReading.valueHours, capturedAt: extras.latestMeterReading.capturedAt.toISOString() }
            : null,
        }
      : {}),
  }
}

function serializeMeterReading(row: OracleMeterReadingRow): MeterReading {
  return {
    id: row.id,
    equipmentId: row.equipmentId,
    operationId: row.operationId,
    inspectionId: row.inspectionId,
    valueHours: row.valueHours,
    capturedAt: row.capturedAt.toISOString(),
    source: row.source as MeterReadingSource,
    provenance: row.provenance,
    quality: row.quality,
    operatorId: row.operatorId,
    isEstimated: row.isEstimated,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt.toISOString(),
  }
}

async function loadOperationDetail(reader: OracleAppReader, operationId: string, req: CtxRequest): Promise<Operation> {
  const detail = await reader.getOperation(operationId)
  if (!detail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
  const [events, latest] = await Promise.all([
    reader.listOperationEvents(operationId),
    detail.operation.equipmentId ? reader.getLatestMeterReading(detail.operation.equipmentId) : Promise.resolve(null),
  ])
  return serializeOperation(detail.operation, {
    equipment: detail.equipment ? { id: detail.equipment.id, make: detail.equipment.make, model: detail.equipment.model, serialNumber: detail.equipment.serialNumber } : null,
    farmName: detail.farm?.name ?? null,
    events: events.map(serializeOperationEvent),
    latestMeterReading: latest,
  })
}

// ---------------------------------------------------------------------------
// POST /api/operations — cria a operação START_PENDING
// ---------------------------------------------------------------------------

operationsRouter.post(
  '/',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const body = parseBody(createOperationSchema, req.body, req.requestId)
    if (req.ctx.userId == null) {
      throw ApiErrors.scopeForbidden(
        'Usuário ainda não sincronizado (S04): sem identidade interna não é possível criar operação.',
        { requestId: req.requestId },
      )
    }
    if (!req.ctx.farmIds.includes(body.farmId)) {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }

    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const farm = await reader.getFarm(body.farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })

    const equipment = await reader.getEquipment(body.equipmentId)
    if (!equipment) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })
    if (equipment.currentFarmId !== body.farmId) {
      throw ApiErrors.scopeForbidden('Equipamento não pertence à fazenda declarada', { requestId: req.requestId })
    }

    let openingInspectionId: string | null = null
    if (body.openingInspectionId) {
      const inspection = await reader.getInspection(body.openingInspectionId)
      if (!inspection) throw ApiErrors.notFound('Vistoria de abertura não encontrada', { requestId: req.requestId })
      if (inspection.farmId !== body.farmId || inspection.equipmentId !== body.equipmentId) {
        throw ApiErrors.validation('Vistoria de abertura não pertence à fazenda/equipamento informados', [
          { field: 'openingInspectionId', issue: 'vistoria incompatível com fazenda/equipamento' },
        ], { requestId: req.requestId })
      }
      // Guarda de duplicidade: uma vistoria de abertura gera no máximo uma operação.
      const existingOp = await reader.getOperationByOpeningInspectionId(body.openingInspectionId)
      if (existingOp) {
        throw ApiErrors.stateConflict('Já existe uma operação para esta vistoria de abertura', [
          { field: 'openingInspectionId', issue: 'operação já vinculada a esta vistoria' },
        ], { requestId: req.requestId })
      }
      openingInspectionId = body.openingInspectionId
    }

    const operationId = uuidv7()
    await store.withTransaction(async (tx) => {
      await store.createOperation(tx, {
        id: operationId,
        organizationId: farm.organizationId,
        farmId: body.farmId,
        equipmentId: body.equipmentId,
        operatorId: req.ctx.userId!,
        openingInspectionId,
      })
      // A operação nasce START_PENDING; o STARTED é emitido apenas na transição
      // real via POST /:id/start (ledger fiel às transições — sem STARTED duplicado).
      await store.writeAudit(tx, {
        entityType: 'operation',
        entityId: operationId,
        actorId: req.ctx.userId,
        action: 'CREATE',
        after: { id: operationId, status: 'START_PENDING', farmId: body.farmId, equipmentId: body.equipmentId, openingInspectionId },
        requestId: req.requestId,
      })
    })

    res.status(201).json(await loadOperationDetail(reader, operationId, req))
  }),
)

// ---------------------------------------------------------------------------
// POST /api/meter-readings — leitura de horímetro (FIELD_OPERATOR)
// ---------------------------------------------------------------------------

operationsRouter.post(
  '/meter-readings',
  ...authed(['FIELD_OPERATOR'], async (req, res) => {
    const body = parseBody(createMeterReadingSchema, req.body, req.requestId)
    if (req.ctx.userId == null) {
      throw ApiErrors.scopeForbidden(
        'Usuário ainda não sincronizado (S04): sem identidade interna não é possível registrar leitura.',
        { requestId: req.requestId },
      )
    }

    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const equipment = await reader.getEquipment(body.equipmentId)
    if (!equipment) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })

    if (body.operationId) {
      const operationDetail = await reader.getOperation(body.operationId)
      if (!operationDetail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
      if (operationDetail.operation.equipmentId !== body.equipmentId) {
        throw ApiErrors.validation('Operação não pertence ao equipamento informado', [
          { field: 'operationId', issue: 'operação incompatível com o equipamento' },
        ], { requestId: req.requestId })
      }
      // O escopo da operação é autoritativo (fazenda OU operador) — permite que o
      // FIELD_OPERATOR registre leitura da operação que opera mesmo com farmIds
      // alterado no meio do turno.
      assertOperationInScope(req, operationDetail.operation)
    } else {
      // Sem operação vinculada: exige a fazenda atual no escopo.
      if (equipment.currentFarmId == null || !req.ctx.farmIds.includes(equipment.currentFarmId)) {
        throw ApiErrors.scopeForbidden('Equipamento fora do escopo do usuário', { requestId: req.requestId })
      }
    }

    const persistReading = async (): Promise<MeterReading> => {
      const readingId = uuidv7()
      await store.withTransaction(async (tx) => {
        await store.insertMeterReading(tx, {
          id: readingId,
          equipmentId: body.equipmentId,
          operationId: body.operationId ?? null,
          valueHours: body.valueHours,
          capturedAt: new Date(body.capturedAt),
          source: (body.source ?? 'APP_CAPTURED') as MeterReadingSource,
          quality: body.quality ?? null,
          operatorId: req.ctx.userId,
          isEstimated: body.isEstimated ?? false,
        })
        await store.writeAudit(tx, {
          entityType: 'meter_reading',
          entityId: readingId,
          actorId: req.ctx.userId,
          action: 'CREATE',
          after: { id: readingId, equipmentId: body.equipmentId, operationId: body.operationId ?? null, valueHours: body.valueHours, source: body.source ?? 'APP_CAPTURED' },
          requestId: req.requestId,
        })
      })

      const reading = await reader.getMeterReading(readingId)
      return reading ? serializeMeterReading(reading) : ({ id: readingId } as MeterReading)
    }

    const idempotencyKey = getIdempotencyKey(req)
    const result = idempotencyKey
      ? await runIdempotentOracle(getOracleAppConnection, {
          resourceType: 'meter-reading.create',
          key: `${req.ctx.userId}:${idempotencyKey}`,
          requestHash: hashBody(body),
          work: async () => ({ status: 201, body: await persistReading() }),
        })
      : { status: 201, body: await persistReading(), replay: false }
    res.status(result.status).json(result.body)
  }),
)

// POST /api/operations/start — comando único e idempotente para iniciar turno.
operationsRouter.post(
  '/start',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const body = parseBody(startOperationSchema, req.body, req.requestId)
    const idempotencyKey = getIdempotencyKey(req)
    if (!idempotencyKey) {
      throw ApiErrors.validation('Idempotency-Key é obrigatório para iniciar um turno', [
        { field: 'Idempotency-Key', issue: 'gere uma chave única por tentativa de início' },
      ], { requestId: req.requestId })
    }
    if (req.ctx.userId == null) {
      throw ApiErrors.scopeForbidden(
        'Usuário ainda não sincronizado: sem identidade interna não é possível iniciar operação.',
        { requestId: req.requestId },
      )
    }
    if (!req.ctx.farmIds.includes(body.farmId)) {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }

    const reader = new OracleAppReader()
    const store = new OracleAppStore()
    const farm = await reader.getFarm(body.farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })

    const equipment = await reader.getEquipment(body.equipmentId)
    if (!equipment) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })
    if (equipment.currentFarmId !== body.farmId) {
      throw ApiErrors.scopeForbidden('Equipamento não pertence à fazenda declarada', { requestId: req.requestId })
    }

    if (body.openingInspectionId) {
      const inspection = await reader.getInspection(body.openingInspectionId)
      if (!inspection) throw ApiErrors.notFound('Vistoria de abertura não encontrada', { requestId: req.requestId })
      if (inspection.farmId !== body.farmId || inspection.equipmentId !== body.equipmentId) {
        throw ApiErrors.validation('Vistoria de abertura não pertence à fazenda/equipamento informados', [
          { field: 'openingInspectionId', issue: 'vistoria incompatível com fazenda/equipamento' },
        ], { requestId: req.requestId })
      }
    }

    const result = await runIdempotentOracle(getOracleAppConnection, {
      resourceType: 'operation.start',
      key: `${req.ctx.userId}:${idempotencyKey}`,
      requestHash: hashBody(body),
      work: async () => {
        const operationId = uuidv7()
        const startedAt = new Date()
        const started = await store.withTransaction(async (tx) =>
          store.startOperation(tx, {
            id: operationId,
            organizationId: farm.organizationId,
            farmId: body.farmId,
            equipmentId: body.equipmentId,
            operatorId: req.ctx.userId!,
            openingInspectionId: body.openingInspectionId ?? null,
            startedAt,
            requestId: req.requestId,
          }),
        )
        const operation = await loadOperationDetail(reader, started.operationId, req)
        return { status: started.created ? 201 : 200, body: operation }
      },
    })

    res.status(result.status).json(result.body)
  }),
)

// ---------------------------------------------------------------------------
// GET /api/meter-readings — lista escopada
// ---------------------------------------------------------------------------

operationsRouter.get(
  '/meter-readings',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(meterReadingsListQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()

    if (query.equipmentId) {
      const equipment = await reader.getEquipment(query.equipmentId)
      if (!equipment) throw ApiErrors.notFound('Equipamento não encontrado', { requestId: req.requestId })
      if (equipment.currentFarmId == null || !req.ctx.farmIds.includes(equipment.currentFarmId)) {
        throw ApiErrors.scopeForbidden('Equipamento fora do escopo do usuário', { requestId: req.requestId })
      }
    }
    if (query.operationId) {
      const operationDetail = await reader.getOperation(query.operationId)
      if (!operationDetail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
      assertOperationInScope(req, operationDetail.operation)
    }

    const operatorId =
      req.ctx.role === 'FIELD_OPERATOR' && !query.equipmentId && !query.operationId && req.ctx.userId != null ? req.ctx.userId : undefined
    const result = await reader.listMeterReadings({
      farmIds: req.ctx.farmIds,
      equipmentId: query.equipmentId,
      operationId: query.operationId,
      operatorId,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.status(200).json(serializePage(result.rows.map(serializeMeterReading), query.page, query.pageSize, result.total))
  }),
)

// ---------------------------------------------------------------------------
// Transições de estado (com evento append-only + auditoria)
// ---------------------------------------------------------------------------

async function runTransition(
  req: CtxRequest,
  res: Response,
  operationId: string,
  opts: { allowedFrom: OperationStatus[]; toStatus: OperationStatus; eventType: OperationEventType },
): Promise<void> {
  const reader = new OracleAppReader()
  const store = new OracleAppStore()

  const operation = await loadScopedOperation(reader, operationId, req)
  if (!opts.allowedFrom.includes(operation.status as OperationStatus)) {
    throw ApiErrors.stateConflict(
      `Operação não pode ser transicionada para ${opts.toStatus} no estado ${operation.status}`,
      [{ field: 'status', issue: `transição só é aplicável a ${opts.allowedFrom.join('/')} (${operation.status})` }],
      { requestId: req.requestId },
    )
  }

  const at = new Date()
  const applied = await store.withTransaction(async (tx) => {
    const ok = await store.transitionOperation(tx, { id: operationId, fromStatus: operation.status as OperationStatus, toStatus: opts.toStatus, at })
    if (!ok) return false
    await store.appendOperationEvent(tx, { operationId, eventType: opts.eventType, occurredAt: at, requestId: req.requestId })
    await store.writeAudit(tx, {
      entityType: 'operation',
      entityId: operationId,
      actorId: req.ctx.userId,
      action: 'STATUS_CHANGE',
      before: { status: operation.status },
      after: { status: opts.toStatus, at: at.toISOString() },
      requestId: req.requestId,
    })
    return true
  })
  if (!applied) {
    throw ApiErrors.stateConflict('Operação mudou de estado concorrentemente; tente novamente', undefined, { requestId: req.requestId })
  }
  res.status(200).json(await loadOperationDetail(reader, operationId, req))
}

operationsRouter.post('/:id/start', ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
  await runTransition(req, res, paramString(req, 'id'), { allowedFrom: ['START_PENDING'], toStatus: 'ACTIVE', eventType: 'STARTED' })
}))

operationsRouter.post('/:id/pause', ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
  await runTransition(req, res, paramString(req, 'id'), { allowedFrom: ['ACTIVE'], toStatus: 'PAUSED', eventType: 'PAUSED' })
}))

operationsRouter.post('/:id/resume', ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
  await runTransition(req, res, paramString(req, 'id'), { allowedFrom: ['PAUSED'], toStatus: 'ACTIVE', eventType: 'RESUMED' })
}))

operationsRouter.post('/:id/cancel', ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
  await runTransition(req, res, paramString(req, 'id'), { allowedFrom: ['START_PENDING', 'ACTIVE', 'PAUSED'], toStatus: 'CANCELLED', eventType: 'CANCELLED' })
}))

// ---------------------------------------------------------------------------
// POST /api/operations/:id/finish — ACTIVE|PAUSED → FINISHED (+ leitura final opcional)
// ---------------------------------------------------------------------------

operationsRouter.post(
  '/:id/finish',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const body = parseBody(finishOperationSchema, req.body ?? {}, req.requestId)
    const operationId = paramString(req, 'id')
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const operation = await loadScopedOperation(reader, operationId, req)
    if (operation.status !== 'ACTIVE' && operation.status !== 'PAUSED') {
      throw ApiErrors.stateConflict(
        `Operação não pode ser finalizada no estado ${operation.status}`,
        [{ field: 'status', issue: `finish só é aplicável a ACTIVE/PAUSED (${operation.status})` }],
        { requestId: req.requestId },
      )
    }

    // Mesma regra de monotonicidade do ledger: leitura final não pode ser menor
    // que a última registrada para o equipamento.
    if (body.finalMeterReading != null) {
      const latest = await reader.getLatestMeterReading(operation.equipmentId)
      if (latest && body.finalMeterReading < latest.valueHours) {
        throw ApiErrors.stateConflict('Leitura final inferior ao último registrado para o equipamento', [
          { field: 'finalMeterReading', issue: `leitura ${body.finalMeterReading} < último registrado ${latest.valueHours}` },
        ], { requestId: req.requestId })
      }
    }

    const at = new Date()
    const applied = await store.withTransaction(async (tx) => {
      const ok = await store.finalizeOperation(tx, { id: operationId, finalMeterReading: body.finalMeterReading ?? null, finishedAt: at })
      if (!ok) return false
      await store.appendOperationEvent(tx, { operationId, eventType: 'FINISHED', occurredAt: at, requestId: req.requestId })
      await store.writeAudit(tx, {
        entityType: 'operation',
        entityId: operationId,
        actorId: req.ctx.userId,
        action: 'STATUS_CHANGE',
        before: { status: operation.status },
        after: { status: 'FINISHED', at: at.toISOString(), finalMeterReading: body.finalMeterReading ?? null },
        requestId: req.requestId,
      })
      return true
    })
    if (!applied) {
      throw ApiErrors.stateConflict('Operação mudou de estado concorrentemente; tente novamente', undefined, { requestId: req.requestId })
    }
    res.status(200).json(await loadOperationDetail(reader, operationId, req))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/operations — lista escopada
// ---------------------------------------------------------------------------

operationsRouter.get(
  '/',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const query = parseQuery(operationsListQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()

    const farmIds = req.ctx.farmIds
    const operatorId = req.ctx.role === 'FIELD_OPERATOR' && req.ctx.userId != null ? req.ctx.userId : undefined
    if (farmIds.length === 0 && !operatorId) {
      res.status(200).json(serializePage([], query.page, query.pageSize, 0))
      return
    }

    const result = await reader.listOperations({
      farmIds: farmIds.length > 0 ? farmIds : undefined,
      farmId: query.farmId,
      operatorId,
      equipmentId: query.equipmentId,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.status(200).json(
      serializePage(
        result.rows.map((row) => serializeOperation(row.operation, { equipment: row.equipment, farmName: row.farm?.name ?? null })),
        query.page,
        query.pageSize,
        result.total,
      ),
    )
  }),
)

// ---------------------------------------------------------------------------
// GET /api/operations/:id — detalhe com eventos + última leitura
// ---------------------------------------------------------------------------

operationsRouter.get(
  '/:id',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER'], async (req, res) => {
    const operationId = paramString(req, 'id')
    const reader = new OracleAppReader()

    const detail = await reader.getOperation(operationId)
    if (!detail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
    assertOperationInScope(req, detail.operation)

    res.status(200).json(await loadOperationDetail(reader, operationId, req))
  }),
)

// GET /api/operations/:id/alerts — polling escopado do feed de alertas da operação (S5).
operationsRouter.get(
  '/:id/alerts',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const operationId = paramString(req, 'id')
    const query = parseQuery(paginationQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()

    const detail = await reader.getOperation(operationId)
    if (!detail) throw ApiErrors.notFound('Operação não encontrada', { requestId: req.requestId })
    assertOperationInScope(req, detail.operation)

    const result = await reader.listAlerts({ operationId, page: query.page, pageSize: query.pageSize })
    res.status(200).json(serializePage(result.rows.map(serializeAlert), query.page, query.pageSize, result.total))
  }),
)
