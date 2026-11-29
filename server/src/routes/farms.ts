/**
 * farms.ts — rotas de fazendas (api-contract §10.2).
 *
 * GET  /api/farms — RURAL_USER · SOMPO_REVIEWER · FIELD_OPERATOR · Page<Farm> do escopo.
 * POST /api/farms — RURAL_USER + membership OWNER/ADMIN (banco) · cria sob a org FARM.
 *
 * Oracle First (S9 / ADR-0005): FR_FARMS via reader/store.
 */

import { Router } from 'express'

import { authed, type AsyncHandler, type CtxRequest } from '../lib/http'
import { parseBody, parseQuery, paginationQuerySchema, createFarmSchema } from '../lib/validation'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import type { Role } from '../types/contracts'
import { serializeFarm, serializePage } from '../lib/serialize'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'

export const farmsRouter = Router()

/** Resolve a org FARM do usuário (a fazenda é criada sob a org do produtor). */
async function resolveUserFarmOrg(req: CtxRequest): Promise<string> {
  const reader = new OracleAppReader()
  for (const orgId of req.ctx.orgIds) {
    const org = await reader.getOrganization(orgId)
    if (org && org.type === 'FARM' && org.status === 'ACTIVE') {
      if (req.ctx.isAdmin) return orgId
      if (req.ctx.userId == null) throw ApiErrors.scopeForbidden('Usuário não sincronizado (S04)', { requestId: req.requestId })
      const membership = await reader.getMembershipByOrgAndUser(orgId, req.ctx.userId)
      if (membership && membership.status === 'ACTIVE' && (membership.role === 'OWNER' || membership.role === 'ADMIN')) {
        return orgId
      }
    }
  }
  throw ApiErrors.scopeForbidden('Usuário não pertence a uma organização FARM ativa com role OWNER/ADMIN', { requestId: req.requestId })
}

// ---------------------------------------------------------------------------
// GET /api/farms
// ---------------------------------------------------------------------------

/**
 * Leitura da frota de fazendas por papel (S4/Q-6): produtor vê as próprias,
 * operador vê as fazendas atribuídas (FR_FIELD_ASSIGNMENTS → ctx.farmIds) e
 * revisor vê o escopo (FARM/PORTFOLIO/EQUIPMENT → ctx.farmIds). O gate de linha
 * continua em `ctx.farmIds`; a role gateia só a entrada na rota.
 */
export const FARMS_READ_ROLES: Role[] = ['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR']

export const listFarmsHandler: AsyncHandler = async (req, res) => {
  const page = parseQuery(paginationQuerySchema, req.query, req.requestId)
  const reader = new OracleAppReader()
  const result = await reader.listFarms({ farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds, page: page.page, pageSize: page.pageSize, includeInactive: req.ctx.isAdmin })
  // Cerca embutida na lista: UMA query para os ids da página (sem N+1 no frontend).
  const geofenceVersions = await reader.listActiveGeofenceVersions(result.rows.map((row) => row.id))
  const data = result.rows.map((row) =>
    serializeFarm(row as never, {
      hasGeofence: geofenceVersions.has(row.id),
      geofenceVersion: geofenceVersions.get(row.id) ?? null,
    }),
  )
  res.status(200).json(serializePage(data, page.page, page.pageSize, result.total))
}

farmsRouter.get('/', ...authed(FARMS_READ_ROLES, listFarmsHandler))

// ---------------------------------------------------------------------------
// POST /api/farms
// ---------------------------------------------------------------------------

farmsRouter.post(
  '/',
  ...authed(['RURAL_USER'], async (req, res) => {
    const body = parseBody(createFarmSchema, req.body, req.requestId)
    const orgId = await resolveUserFarmOrg(req)

    // Oracle First (ADR-0005/S9): FR_FARMS via OracleAppStore.
    const id = uuidv7()
    const store = new OracleAppStore()
    await store.withTransaction(async (tx) => {
      await store.createFarm(tx, {
        id,
        organizationId: orgId,
        name: body.name,
        city: body.city,
        uf: body.uf,
        region: body.region ?? null,
        cep: body.cep ?? null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        cropType: body.cropType ?? null,
      })
    })

    res.status(201).json(
      serializeFarm({
        id,
        organizationId: orgId,
        name: body.name,
        city: body.city,
        uf: body.uf,
        region: body.region ?? null,
        cep: body.cep ?? null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        cropType: body.cropType ?? null,
        active: true,
        createdAt: new Date(),
      } as never),
    )
  }),
)