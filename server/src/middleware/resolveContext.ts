/**
 * resolveContext.ts — RBAC camada 2 (escopo de dados por linha): monta `req.ctx`.
 *
 * Fonte: api-contract §3.3. Toda leitura/escrita aplica o escopo do usuário (cross-tenant).
 * O claim gateia a rota (`requireRole`); o BANCO gateia a linha (`req.ctx.farmIds` / escopo
 * do revisor). Revisor NUNCA enxerga nome do operador/dono (a UI/rota omite).
 *
 * Oracle First (S9 / ADR-0005): o contexto resolve 100% em FR_* via `OracleAppReader`.
 * Quando o usuário ainda não foi sincronizado pelo webhook Clerk (S04), monta contexto
 * VAZIO (least privilege): rotas retornam vazio/403.
 */

import type { RequestHandler } from 'express'
import { getAuth } from '@clerk/express'

import { EMPTY_CONTEXT, type RequestContext } from '../lib/context'
import { ApiErrors } from '../types/errors'
import { roleFromClaims } from './requireRole'
import type { Role } from '../types/contracts'
import { OracleAppReader } from '../lib/oracle-app-reader'

declare global {
  namespace Express {
    interface Request {
      /** Contexto de escopo por linha — montado pelo `resolveContext`. */
      ctx: RequestContext
      /** Correlação com `audit_log.request_id` e header `X-Request-Id` (requestIdMiddleware). */
      requestId: string
    }
  }
}

export { RequestContext }

/** Mesmo vínculo Clerk → usuário → membership → fazenda, lendo FR_* no Oracle. */
export async function resolveOracle(clerkUserId: string, claimRole: Role | null): Promise<RequestContext> {
  const reader = new OracleAppReader()
  const user = await reader.resolveUser(clerkUserId)
  if (!user) {
    return { ...EMPTY_CONTEXT, clerkUserId, role: claimRole ?? 'RURAL_USER' }
  }

  const role = claimRole ?? (user.role as Role)
  if (role === 'SOMPO_REVIEWER') {
    const reviewerScope = await reader.listReviewerScope(user.id)
    const farmIds = new Set<string>()
    // Deduplica os alvos antes de consultar: N entradas PORTFOLIO da mesma org e N
    // entradas EQUIPMENT do mesmo ativo não repetem a query dentro desta requisição.
    // (Sem cache de autorização — a deduplicação vive só no escopo desta resolução.)
    const portfolioOrgIds = new Set<string>()
    const equipmentIds = new Set<string>()
    for (const entry of reviewerScope) {
      if (entry.scopeType === 'FARM' && entry.farmId) farmIds.add(entry.farmId)
      if (entry.scopeType === 'PORTFOLIO' && entry.portfolioOrgId) portfolioOrgIds.add(entry.portfolioOrgId)
      if (entry.scopeType === 'EQUIPMENT' && entry.equipmentId) equipmentIds.add(entry.equipmentId)
    }
    if (portfolioOrgIds.size > 0) {
      for (const id of await reader.listFarmIdsByOrganizations([...portfolioOrgIds])) farmIds.add(id)
    }
    for (const equipmentId of equipmentIds) {
      const equipment = await reader.getEquipment(equipmentId)
      if (equipment?.currentFarmId) farmIds.add(equipment.currentFarmId)
    }
    return { userId: user.id, clerkUserId, role, orgIds: user.orgIds, farmIds: [...farmIds], reviewerScope, isAdmin: false }
  }

  // FIELD_OPERATOR: escopo explícito por FR_FIELD_ASSIGNMENTS (fazendas + fazendas
  // dos equipamentos atribuídos) — não herda a visão inteira das memberships.
  if (role === 'FIELD_OPERATOR') {
    const assignments = await reader.listFieldAssignments(user.id)
    const farmIds = new Set<string>()
    for (const assignment of assignments) {
      if (assignment.farmId) farmIds.add(assignment.farmId)
      if (assignment.equipmentId) {
        const equipment = await reader.getEquipment(assignment.equipmentId)
        if (equipment?.currentFarmId) farmIds.add(equipment.currentFarmId)
      }
    }
    return { userId: user.id, clerkUserId, role, orgIds: user.orgIds, farmIds: [...farmIds], reviewerScope: [], isAdmin: false }
  }

  const farmIds = role === 'DATA_ADMIN_DEMO'
    ? await reader.listAllFarmIds()
    : await reader.listFarmIdsByOrganizations(user.orgIds)
  return { userId: user.id, clerkUserId, role, orgIds: user.orgIds, farmIds, reviewerScope: [], isAdmin: role === 'DATA_ADMIN_DEMO' }
}

/**
 * Middleware: monta `req.ctx` a partir do usuário autenticado. Deve rodar DEPOIS de
 * `requireRole` (que valida o claim) e antes do handler (que filtra por `ctx`).
 */
const pendingContextResolutions = new Map<string, Promise<RequestContext>>()

/** Compartilha somente resoluções concorrentes; não mantém autorização stale em cache. */
export function resolveContextSingleFlight(
  clerkUserId: string,
  claimRole: Role | null,
  resolver: () => Promise<RequestContext> = () => resolveOracle(clerkUserId, claimRole),
): Promise<RequestContext> {
  const key = `${clerkUserId}:${claimRole ?? 'db-role'}`
  const pending = pendingContextResolutions.get(key)
  if (pending) return pending

  const next = Promise.resolve().then(resolver)
  pendingContextResolutions.set(key, next)
  const clear = () => {
    if (pendingContextResolutions.get(key) === next) pendingContextResolutions.delete(key)
  }
  void next.then(clear, clear)
  return next
}

export function resolveContext(): RequestHandler {
  return async (req, _res, next) => {
    try {
      let auth
      try {
        auth = getAuth(req)
      } catch {
        // Dev sem chave Clerk → sem auth configurada.
        next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
        return
      }
      if (!auth.isAuthenticated || !auth.userId) {
        next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
        return
      }
      const claimRole = roleFromClaims(auth.sessionClaims as Record<string, unknown> | undefined)
      req.ctx = await resolveContextSingleFlight(auth.userId, claimRole)
      next()
    } catch (err) {
      next(err)
    }
  }
}
