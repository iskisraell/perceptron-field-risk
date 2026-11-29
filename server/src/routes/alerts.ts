/**
 * alerts.ts — inbox operacional de alertas (S5).
 *
 * Oracle-first: leitura em FR_OPERATIONAL_ALERTS, escrita via store. Rotas:
 * - GET  /api/alerts               — lista escopada (farmIds/status/equipmentId).
 * - POST /api/alerts/:id/acknowledge — OPEN → ACKNOWLEDGED (evento append-only).
 * - POST /api/alerts/:id/resolve     → RESOLVED.
 *
 * O polling da operação é GET /api/operations/:id/alerts (em operations.ts).
 */

import { Router } from 'express'
import { z } from 'zod'

import { authed, paramString } from '../lib/http'
import { parseQuery, paginationQuerySchema, uuidSchema } from '../lib/validation'
import { serializePage } from '../lib/serialize'
import { ApiErrors } from '../types/errors'
import { OracleAppReader, type OracleAlertRow } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'
import type { AlertSeverity, AlertStatus, AlertType } from '../types/contracts'

export const alertsRouter = Router()

const alertsListQuerySchema = paginationQuerySchema.extend({
  farmId: uuidSchema.optional(),
  equipmentId: z.string().uuid().optional(),
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']).optional(),
})

export function serializeAlert(row: OracleAlertRow): {
  id: string
  farmId: string | null
  equipmentId: string | null
  operationId: string | null
  severity: AlertSeverity
  type: AlertType
  title: string
  detail: string | null
  action: string | null
  status: AlertStatus
  occurredAt: string
  replayId: string | null
  source: string
  provenance: string | null
} {
  return {
    id: row.id,
    farmId: row.farmId,
    equipmentId: row.equipmentId,
    operationId: row.operationId,
    severity: row.severity as AlertSeverity,
    type: row.type as AlertType,
    title: row.title,
    detail: row.detail,
    action: row.action,
    status: row.status as AlertStatus,
    occurredAt: row.occurredAt.toISOString(),
    replayId: row.replayId,
    source: row.source,
    provenance: row.provenance,
  }
}

// GET /api/alerts — lista escopada
alertsRouter.get(
  '/',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(alertsListQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()
    const result = await reader.listAlerts({
      farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds,
      farmId: query.farmId,
      equipmentId: query.equipmentId,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.status(200).json(serializePage(result.rows.map(serializeAlert), query.page, query.pageSize, result.total))
  }),
)

// POST /api/alerts/:id/acknowledge
alertsRouter.post(
  '/:id/acknowledge',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const alertId = paramString(req, 'id')
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const alert = await reader.getAlert(alertId)
    if (!alert) throw ApiErrors.notFound('Alerta não encontrado', { requestId: req.requestId })
    if (alert.farmId && !req.ctx.farmIds.includes(alert.farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Alerta fora do escopo do usuário', { requestId: req.requestId })
    }

    const applied = await store.withTransaction(async (tx) => {
      return store.acknowledgeAlert(tx, { id: alertId, actorId: req.ctx.userId, at: new Date() })
    })
    if (!applied) throw ApiErrors.stateConflict('Alerta não está OPEN para reconhecimento', undefined, { requestId: req.requestId })

    const updated = await reader.getAlert(alertId)
    res.status(200).json(updated ? serializeAlert(updated) : { id: alertId, status: 'ACKNOWLEDGED' })
  }),
)

// POST /api/alerts/:id/resolve
alertsRouter.post(
  '/:id/resolve',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const alertId = paramString(req, 'id')
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const alert = await reader.getAlert(alertId)
    if (!alert) throw ApiErrors.notFound('Alerta não encontrado', { requestId: req.requestId })
    if (alert.farmId && !req.ctx.farmIds.includes(alert.farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Alerta fora do escopo do usuário', { requestId: req.requestId })
    }

    const applied = await store.withTransaction(async (tx) => {
      return store.resolveAlert(tx, { id: alertId, actorId: req.ctx.userId, at: new Date() })
    })
    if (!applied) throw ApiErrors.stateConflict('Alerta não está aberto para resolução', undefined, { requestId: req.requestId })

    const updated = await reader.getAlert(alertId)
    res.status(200).json(updated ? serializeAlert(updated) : { id: alertId, status: 'RESOLVED' })
  }),
)
