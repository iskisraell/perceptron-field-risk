/**
 * geofence.ts — cerca operacional da fazenda (S7).
 *
 * Oracle-first. Rotas:
 * - POST /api/farms/:id/geofence — produtor salva uma nova versão da cerca
 *   (polígono desenhado/importado; origem MANUAL/IMPORTED).
 * - GET  /api/farms/:id/geofence — cerca vigente + versões.
 * - POST /api/location-evaluations — avalia um ponto (GPS) contra a cerca e
 *   registra o fato (INSIDE/OUTSIDE_FENCE) + alerta deduplicado quando fora.
 */

import { Router } from 'express'
import { z } from 'zod'

import { authed, paramString } from '../lib/http'
import { parseBody } from '../lib/validation'
import { ApiErrors } from '../types/errors'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'
import { pointInPolygon, normalizePolygon, type LatLngPoint } from '../lib/geofence'
import { uuidv7 } from '../lib/uuid'

export const geofenceRouter = Router()

const polygonPointSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
})
const saveGeofenceSchema = z.strictObject({
  polygon: z.array(polygonPointSchema).min(3),
  origin: z.enum(['MANUAL', 'IMPORTED']).default('MANUAL'),
})
const evaluateSchema = z.strictObject({
  farmId: z.string().uuid(),
  equipmentId: z.string().uuid().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  gpsAccuracyM: z.number().min(0).optional(),
})

// POST /api/farms/:id/geofence
geofenceRouter.post(
  '/:id/geofence',
  ...authed(['RURAL_USER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const farmId = paramString(req, 'id')
    const body = parseBody(saveGeofenceSchema, req.body, req.requestId)
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    const farm = await reader.getFarm(farmId)
    if (!farm) throw ApiErrors.notFound('Fazenda não encontrada', { requestId: req.requestId })
    if (!req.ctx.farmIds.includes(farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }

    const geofenceId = uuidv7()
    await store.withTransaction(async (tx) => {
      await store.upsertGeofence(tx, {
        id: geofenceId,
        organizationId: farm.organizationId,
        farmId,
        polygon: body.polygon,
        origin: body.origin,
        authorId: req.ctx.userId,
        validFrom: new Date(),
      })
      await store.writeAudit(tx, {
        entityType: 'geofence',
        entityId: geofenceId,
        actorId: req.ctx.userId,
        action: 'CREATE',
        after: { farmId, origin: body.origin, points: body.polygon.length },
        requestId: req.requestId,
      })
    })

    res.status(201).json({ id: geofenceId, farmId, points: body.polygon.length, origin: body.origin })
  }),
)

// GET /api/farms/:id/geofence
geofenceRouter.get(
  '/:id/geofence',
  ...authed(['RURAL_USER', 'FIELD_OPERATOR', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const farmId = paramString(req, 'id')
    const reader = new OracleAppReader()
    if (!req.ctx.farmIds.includes(farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    const [active, versions] = await Promise.all([reader.getActiveGeofence(farmId), reader.listGeofences(farmId)])
    res.status(200).json({ farmId, active, versions })
  }),
)

// POST /api/farms/location-evaluations — avalia um ponto e gera alerta se fora da cerca.
geofenceRouter.post(
  '/location-evaluations',
  ...authed(['FIELD_OPERATOR', 'RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(evaluateSchema, req.body, req.requestId)
    const reader = new OracleAppReader()
    const store = new OracleAppStore()

    if (!req.ctx.farmIds.includes(body.farmId) && req.ctx.role !== 'DATA_ADMIN_DEMO') {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }

    const geofence = await reader.getActiveGeofence(body.farmId)
    const polygon = geofence ? normalizePolygon(geofence.polygon) : []
    const inside = polygon.length >= 3 ? pointInPolygon({ lat: body.lat, lng: body.lng }, polygon as LatLngPoint[]) : null

    const evaluatedAt = new Date()
    const alertId = uuidv7()
    const created = await store.withTransaction(async (tx) => {
      await store.insertLocationEvaluation(tx, {
        farmId: body.farmId,
        equipmentId: body.equipmentId ?? null,
        lat: body.lat,
        lng: body.lng,
        gpsAccuracyM: body.gpsAccuracyM ?? null,
        insideFence: inside === true,
        geofenceId: geofence?.id ?? null,
        evaluatedAt,
      })
      if (inside === false) {
        const result = await store.insertAlert(tx, {
          id: alertId,
          farmId: body.farmId,
          equipmentId: body.equipmentId ?? null,
          severity: 'WARNING',
          type: 'GEOFENCE',
          title: 'Equipamento fora da cerca operacional',
          detail: `Ponto (${body.lat.toFixed(5)}, ${body.lng.toFixed(5)}) fora do polígono vigente (v${geofence?.version ?? '—'})`,
          action: 'Verificar deslocamento autorizado, precisão do GPS ou cerca desatualizada',
          dedupeKey: `geofence:${body.farmId}:${body.equipmentId ?? 'point'}:${evaluatedAt.toISOString().slice(0, 16)}`,
          occurredAt: evaluatedAt,
          source: 'GEOFENCE',
          provenance: 'server-evaluation',
        })
        return result.created
      }
      return false
    })

    res.status(200).json({
      farmId: body.farmId,
      insideFence: inside,
      geofenceVersion: geofence?.version ?? null,
      evaluatedAt: evaluatedAt.toISOString(),
      alertCreated: created ?? false,
    })
  }),
)
