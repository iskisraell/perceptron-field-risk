/**
 * http.ts — composição de middlewares por rota.
 *
 * Padrão (api-contract §3): claim gateia a rota (`requireRole`) → escopo gateia a linha
 * (`resolveContext` → `req.ctx`) → handler com dupla verificação (claim + filtro na query).
 * `authed(roles, handler)` monta os três. Express 5 já encaminha promises rejeitadas ao
 * error handler; o `wrap` torna isso explícito e tipa o handler com `req.ctx`.
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express'

import { requireRole, requireSession } from '../middleware/requireRole'
import { resolveContext } from '../middleware/resolveContext'
import type { Role } from '../types/contracts'
import type { RequestContext } from './context'

export type CtxRequest = Request & { ctx: RequestContext }

export type AsyncHandler = (req: CtxRequest, res: Response, next: NextFunction) => Promise<void>

/**
 * Handler de sessão (onboarding): autenticado, mas SEM `req.ctx` — o usuário novo
 * pode ainda não estar espelhado em FR_USERS, então `resolveContext` não é montado.
 * Lê a identidade via `getAuth(req)`.
 */
export type SessionHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>

/** Wrapper: converte um handler async em RequestHandler (propaga rejeição ao error handler). */
export function wrap(handler: AsyncHandler): RequestHandler {
  return (req, res, next) => {
    void (handler as AsyncHandler)(req as CtxRequest, res, next).catch(next)
  }
}

/** Wrapper do handler de sessão (sem ctx) — mesma propagação de erro do `wrap`. */
export function wrapSession(handler: SessionHandler): RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next)
  }
}

/** Lê um parâmetro de rota como string (params podem vir como string | string[]). */
export function paramString(req: Request, name: string): string {
  const value = req.params[name]
  if (Array.isArray(value)) return value[0] ?? ''
  return value ?? ''
}

/** Lê um parâmetro de querystring como string (query pode vir como string | string[] | ParsedQs). */
export function queryString(req: Request, name: string): string {
  const value = req.query[name]
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : ''
  return typeof value === 'string' ? value : ''
}

/** Middlewares completos para rota autenticada: requireRole → resolveContext → handler. */
export function authed(roles: Role[], handler: AsyncHandler): RequestHandler[] {
  return [requireRole(...roles), resolveContext(), wrap(handler)]
}

/**
 * Middlewares para rota de SESSÃO (sem role): requireSession → handler.
 * Usado pelo onboarding autosserviço; não monta `resolveContext` (usuário novo).
 */
export function sessionAuthed(handler: SessionHandler): RequestHandler[] {
  return [requireSession(), wrapSession(handler)]
}
