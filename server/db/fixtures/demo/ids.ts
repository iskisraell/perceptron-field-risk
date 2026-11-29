/**
 * ids.ts — helpers determinísticos da fixture demo.
 *
 * A fixture precisa ser IDEMPOTENTE: reexecutar não duplica. Usamos UUIDs derivados
 * de sha256(chave estável) e hashes determinísticos, então a segunda execução conflita
 * nas UNIQUEs/PKs e o `onConflictDoNothing` vira no-op.
 */

import { createHash } from 'node:crypto'

/**
 * UUID v4-like determinístico a partir de namespace + chave (não é uuidv7 de propósito:
 * precisa ser estável entre execuções, e o prefixo de tempo do uuidv7 quebraria isso).
 */
export function detUuid(namespace: string, key: string): string {
  const h = createHash('sha256').update(`${namespace}:${key}`).digest()
  const b = h.subarray(0, 16)
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 10
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** sha256 hex. */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

/** Serialização canônica (chaves ordenadas) — espelho da usada no motor para hashes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`
}
