/**
 * Códigos de erro tipados e envelope padrão de erro da API.
 * Espelho de `docs/design/api-contract.md` §4 (envelope único) e do `openapi.yaml` (`ErrorEnvelope`).
 */

/** Códigos canônicos do contrato de erro (api-contract §4). */
export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'ROLE_FORBIDDEN',
  'SCOPE_FORBIDDEN',
  'NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'STATE_CONFLICT',
  'EVIDENCE_NOT_READY',
  'FACT_VETO',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

/** Mapa código → HTTP status (api-contract §4). */
export const HTTP_STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  ROLE_FORBIDDEN: 403,
  SCOPE_FORBIDDEN: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  STATE_CONFLICT: 409,
  EVIDENCE_NOT_READY: 422,
  FACT_VETO: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
}

/** Detalhe opcional de um erro de validação (preenchido em 400/409). */
export interface ErrorDetail {
  field?: string
  issue: string
}

/** Envelope único de erro — sempre no corpo da resposta (api-contract §4). */
export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode
    message: string
    details?: ErrorDetail[]
    /** Correlaciona com `audit_log.request_id` e com o header `X-Request-Id`. */
    requestId?: string
  }
}

/**
 * Erro de aplicação tipado. O middleware de erro converte para o envelope
 * `{ error: { code, message, details?, requestId } }` com o HTTP status do `code`.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly details?: ErrorDetail[]
  readonly requestId?: string

  constructor(
    code: ApiErrorCode,
    message: string,
    options: { details?: ErrorDetail[]; requestId?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = 'ApiError'
    this.code = code
    this.details = options.details
    this.requestId = options.requestId
  }

  get statusCode(): number {
    return HTTP_STATUS_BY_CODE[this.code]
  }

  toEnvelope(requestId?: string): ApiErrorEnvelope {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details && this.details.length > 0 ? { details: this.details } : {}),
        requestId: this.requestId ?? requestId,
      },
    }
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError
}

/** Construtores auxiliares — uso idiomático nos handlers e no guardião. */
export const ApiErrors = {
  validation(message: string, details?: ErrorDetail[], options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('VALIDATION_ERROR', message, { details, ...options })
  },
  unauthorized(message = 'Não autenticado', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('UNAUTHORIZED', message, options)
  },
  roleForbidden(message = 'Autenticado, mas sem a role exigida', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('ROLE_FORBIDDEN', message, options)
  },
  scopeForbidden(message = 'Autenticado, mas fora do escopo de dados', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('SCOPE_FORBIDDEN', message, options)
  },
  notFound(message = 'Recurso não encontrado', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('NOT_FOUND', message, options)
  },
  idempotencyConflict(message: string, details?: ErrorDetail[], options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('IDEMPOTENCY_CONFLICT', message, { details, ...options })
  },
  stateConflict(message: string, details?: ErrorDetail[], options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('STATE_CONFLICT', message, { details, ...options })
  },
  evidenceNotReady(message = 'Evidência não está DONE para submeter a vistoria', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('EVIDENCE_NOT_READY', message, options)
  },
  factVeto(message: string, details?: ErrorDetail[], options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('FACT_VETO', message, { details, ...options })
  },
  rateLimited(message = 'Limite de requisições excedido', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('RATE_LIMITED', message, options)
  },
  internal(message = 'Erro interno', options?: { requestId?: string; cause?: unknown }): ApiError {
    return new ApiError('INTERNAL_ERROR', message, options)
  },
}
