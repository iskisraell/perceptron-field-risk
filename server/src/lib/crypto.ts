/**
 * crypto.ts — helpers neutros de hash (sem dependência de banco).
 *
 * `hashKey`/`hashBody` viviam em `idempotency.ts`, que importa Drizzle/Postgres.
 * Isolados aqui, o caminho Oracle (oracle-app-store) pode usá-los sem puxar o
 * graph Postgres — coerente com a remoção integral do Postgres (ADR-0005, S9).
 */

import { createHash } from 'node:crypto'

/** sha256 da chave crua (em repouso — nunca a chave como texto). */
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** sha256 do corpo (mesma chave + corpo diferente → 409). */
export function hashBody(body: unknown): string {
  return createHash('sha256').update(JSON.stringify(body ?? {})).digest('hex')
}
