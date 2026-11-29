/**
 * uuid.ts — lar neutro do gerador de UUID v7 (ADR-0005 / S9).
 *
 * Antes vivia em `db/schema.ts` (re-exportado por `lib/db.ts`). Com a remoção do
 * Postgres do runtime, as rotas Oracle-only e o pipeline Oracle importam daqui —
 * sem nenhuma dependência de banco.
 */

/** Gera um UUID v7 (timestamp 48 bits + random 74 bits + version/variant). */
export function uuidv7(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  const t = BigInt(Date.now())
  b[0] = Number((t >> 40n) & 0xffn)
  b[1] = Number((t >> 32n) & 0xffn)
  b[2] = Number((t >> 24n) & 0xffn)
  b[3] = Number((t >> 16n) & 0xffn)
  b[4] = Number((t >> 8n) & 0xffn)
  b[5] = Number(t & 0xffn)
  b[6] = (b[6] & 0x0f) | 0x70 // version 7
  b[8] = (b[8] & 0x3f) | 0x80 // variant 10
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
