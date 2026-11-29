/**
 * idempotency-shared.ts — helpers puros de idempotência (sem dependência de banco).
 *
 * S9 / ADR-0005: `runIdempotent` (Postgres) foi removido — o Oracle usa
 * `runIdempotentOracle` (oracle-app-store.ts). Estes helpers neutros continuam
 * servindo as rotas (leitura do header + hashes) sem puxar o graph Postgres.
 */

import type { Request } from 'express'

import { hashBody, hashKey } from './crypto'

export { hashBody, hashKey }

/** Lê o header `Idempotency-Key` (sem validar formato — aceita uuid ou slug). */
export function getIdempotencyKey(req: Request): string | null {
  const k = req.headers['idempotency-key']
  return typeof k === 'string' && k.length > 0 ? k : null
}