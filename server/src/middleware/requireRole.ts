/**
 * requireRole.ts — RBAC camada 1 (capacidade): lê o claim de role assinado do Clerk.
 *
 * Fonte: api-contract §3.2. Clerk = identidade + claim de role; o claim gateia a ROTA.
 * Sem claim configurada (ou fora da lista da rota) ⇒ 403 ROLE_FORBIDDEN (S04 pendente).
 * A camada 2 (escopo de dados por linha) fica no `resolveContext` + filtro na query.
 *
 * O role vive no claim `public_metadata.role` do session token (Clerk JWT), que
 * `getAuth(req).sessionClaims` expõe. `users.role` no banco é espelho (autoridade = Clerk).
 */

import type { RequestHandler } from 'express'
import { getAuth } from '@clerk/express'

import { ApiErrors } from '../types/errors'
import type { Role } from '../types/contracts'

const VALID_ROLES: readonly Role[] = ['RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'FIELD_OPERATOR']

/** Lê o role do claim assinado (sessionClaims.public_metadata.role). */
export function roleFromClaims(sessionClaims: Record<string, unknown> | null | undefined): Role | null {
  const meta = (sessionClaims?.public_metadata ?? null) as Record<string, unknown> | null
  const role = meta?.role
  return typeof role === 'string' && (VALID_ROLES as readonly string[]).includes(role) ? (role as Role) : null
}

/**
 * Middleware: exige autenticação E role no claim.
 * 401 quando não autenticado; 403 quando autenticado sem a role exigida.
 */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    let auth
    try {
      auth = getAuth(req)
    } catch {
      // clerkMiddleware não configurou auth (dev sem chave publishable) → não autenticado.
      next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
      return
    }
    if (!auth.isAuthenticated || !auth.userId) {
      next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
      return
    }
    const role = roleFromClaims(auth.sessionClaims as Record<string, unknown> | undefined)
    if (!role || !roles.includes(role)) {
      next(
        ApiErrors.roleForbidden(
          'Autenticado, mas sem a role exigida para esta rota (claim de role ausente/não autorizado)',
        ),
      )
      return
    }
    next()
  }
}

/**
 * Middleware: exige apenas autenticação (sessão Clerk), SEM exigir role no claim.
 * Para o onboarding autosserviço (ADR-0006) — o usuário novo ainda não tem claim.
 * 401 quando não autenticado.
 */
export function requireSession(): RequestHandler {
  return (req, res, next) => {
    let auth
    try {
      auth = getAuth(req)
    } catch {
      next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
      return
    }
    if (!auth.isAuthenticated || !auth.userId) {
      next(ApiErrors.unauthorized('JWT ausente, inválido ou expirado'))
      return
    }
    next()
  }
}
