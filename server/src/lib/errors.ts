/**
 * errors.ts — envelope de erro único da API + handler global do Express.
 *
 * Fonte canônica: `docs/design/api-contract.md` §4 e `openapi.yaml` (`ErrorEnvelope`).
 * O envelope tipado e o `ApiError` vivem em `src/types/errors.ts` (fonte única, já
 * existente); este módulo adiciona a camada Express: `AppError` (alias de `ApiError`),
 * `requestIdMiddleware` (X-Request-Id), `notFoundHandler` e o `errorHandler` global.
 *
 * Contrato: envelope SEMPRE no corpo `{ error: { code, message, details?, requestId } }` +
 * header `X-Request-Id` em respostas de erro e de sucesso (api-contract §4).
 */

import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

import {
  ApiError,
  ApiErrors,
  HTTP_STATUS_BY_CODE,
  isApiError,
} from '../types/errors'
import type { ApiErrorCode, ApiErrorEnvelope, ErrorDetail } from '../types/errors'

export { ApiError, ApiErrors, HTTP_STATUS_BY_CODE, isApiError }
export type { ApiErrorCode, ApiErrorEnvelope, ErrorDetail }

/** Alias de `ApiError` — o erro tipado de aplicação (AppError = ApiError canônico). */
export type AppError = ApiError

/** Request com `requestId` injetado (correlação com `audit_log.request_id`). */
export interface RequestWithRequestId extends Request {
  requestId: string
}

/** Gera/injeta o `requestId` no request e no header `X-Request-Id` da resposta. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const rid = (req.headers['x-request-id'] as string | undefined) ?? randomUUID()
  ;(req as RequestWithRequestId).requestId = rid
  res.setHeader('X-Request-Id', rid)
  next()
}

/** 404 para rota não mapeada — envelope NOT_FOUND (genérico, não confirma recurso). */
export function notFoundHandler(req: Request, res: Response): void {
  const requestId = (req as RequestWithRequestId).requestId
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'Rota não encontrada', requestId },
  } satisfies ApiErrorEnvelope)
}

/**
 * Handler global de erro (Express 5). Converte `ApiError` no envelope canônico com o
 * HTTP status do código; qualquer outro erro vira `INTERNAL_ERROR` com `requestId`
 * (sem vazar detalhes internos no corpo — o log fica no servidor).
 */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = (req as RequestWithRequestId).requestId

  if (isApiError(err)) {
    res.status(err.statusCode).json(err.toEnvelope(requestId))
    return
  }

  console.error(`[error] requestId=${requestId}`, err)
  res.status(HTTP_STATUS_BY_CODE.INTERNAL_ERROR).json({
    error: { code: 'INTERNAL_ERROR', message: 'Erro interno inesperado', requestId },
  } satisfies ApiErrorEnvelope)
}
