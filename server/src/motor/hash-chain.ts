/**
 * hash-chain.ts — serialização canônica e verificação da hash chain (P3/C5).
 *
 * Fonte única da MESMA composição de hash usada pelo motor para montar `row_hash`:
 * `server/src/motor/index.ts` importa `computeRowHash` daqui, então o valor produzido
 * permanece idêntico ao que já era persistido em `FR_SCORE_SNAPSHOTS` / `FR_EQUIPMENT_PROFILES`.
 *
 * O verificador é PURO (sem banco): recebe a sequência de linhas persistidas, recomputa o
 * `row_hash` de cada uma e confere o encadeamento `prev_hash → row_hash` do elo anterior.
 * Adulteração de conteúdo, de `prev_hash` ou remoção de um elo intermediário quebra a
 * cadeia e aponta o primeiro elo inconsistente — teste de adulteração em `hash-chain.test.ts`.
 */

import { sha256Hex } from './config'

/**
 * Serialização canônica determinística: chaves de objeto ordenadas, sem espaços,
 * para que o hash não dependa da ordem de declaração dos campos.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`
}

/** row_hash = sha256(serialização canônica da linha, excluindo row_hash). */
export function computeRowHash(fields: Record<string, unknown>): string {
  const { rowHash: _rowHash, ...rest } = fields
  return sha256Hex(canonicalJson(rest))
}

/** Linha persistida de uma cadeia: `row_hash` declarado + `prev_hash` + conteúdo. */
export interface HashChainRow {
  rowHash: string
  prevHash: string | null
  [field: string]: unknown
}

export type HashChainBreakReason = 'ROW_HASH_MISMATCH' | 'PREV_HASH_MISMATCH'

export type HashChainVerification =
  | { ok: true }
  | {
      ok: false
      /** Índice (0-based) do primeiro elo inconsistente. */
      brokenIndex: number
      reason: HashChainBreakReason
      /** Valor esperado (row_hash recomputado ou row_hash do elo anterior). */
      expected: string | null
      /** Valor encontrado na linha. */
      actual: string | null
    }

/**
 * Verifica a integridade de uma cadeia de linhas na ordem de inserção (mais antiga → mais nova).
 *
 * - Recomputa `row_hash` do conteúdo de cada linha (excluindo `row_hash`) e compara com o declarado;
 * - Confere que `prev_hash[i] === row_hash[i-1]` para todo elo não-genesis;
 * - Cadeia de um único elo é válida (o genesis não tem antecessor a conferir).
 *
 * Retorna `{ ok: true }` ou o primeiro elo quebrado com a razão.
 */
export function verifyHashChain(rows: readonly HashChainRow[]): HashChainVerification {
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]

    const recomputed = computeRowHash(row as Record<string, unknown>)
    if (recomputed !== row.rowHash) {
      return {
        ok: false,
        brokenIndex: i,
        reason: 'ROW_HASH_MISMATCH',
        expected: row.rowHash,
        actual: recomputed,
      }
    }

    if (i > 0) {
      const previousHash = rows[i - 1].rowHash
      if (row.prevHash !== previousHash) {
        return {
          ok: false,
          brokenIndex: i,
          reason: 'PREV_HASH_MISMATCH',
          expected: previousHash,
          actual: row.prevHash,
        }
      }
    }
  }

  return { ok: true }
}
