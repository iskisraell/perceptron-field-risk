/**
 * hash-chain.test.ts — verificador PURO da hash chain + teste de ADULTERAÇÃO (S5a).
 *
 * Prova que uma linha alterada quebra a verificação e aponta o primeiro elo inconsistente.
 * Não toca banco: a cadeia é montada em memória com a MESMA `computeRowHash` usada pelo motor.
 */
import { describe, expect, it } from 'vitest'

import { computeRowHash, verifyHashChain } from './hash-chain'
import type { HashChainRow } from './hash-chain'

function buildRow(content: Record<string, unknown>, prevHash: string | null): HashChainRow {
  const base = { ...content, prevHash }
  return { ...base, rowHash: computeRowHash(base) }
}

/** Cadeia válida de 3 elos (conteúdo arbitrário, custo baixo). */
function validChain(): HashChainRow[] {
  const row0 = buildRow({ seq: 0, riskScore: 22, note: 'gênese' }, null)
  const row1 = buildRow({ seq: 1, riskScore: 62, note: 'meio' }, row0.rowHash)
  const row2 = buildRow({ seq: 2, riskScore: 40, note: 'topo' }, row1.rowHash)
  return [row0, row1, row2]
}

describe('computeRowHash', () => {
  it('é determinístico e não depende da ordem das chaves', () => {
    expect(computeRowHash({ a: 1, b: 2 })).toBe(computeRowHash({ b: 2, a: 1 }))
  })

  it('exclui o próprio row_hash do cálculo (renomear rowHash não muda o hash)', () => {
    expect(computeRowHash({ rowHash: 'x', a: 1 })).toBe(computeRowHash({ rowHash: 'y', a: 1 }))
  })

  it('inclui o prev_hash no conteúdo hasheado (o elo se compromete com o anterior)', () => {
    expect(computeRowHash({ prevHash: 'p1', a: 1 })).not.toBe(computeRowHash({ prevHash: 'p2', a: 1 }))
  })
})

describe('verifyHashChain — cadeia íntegra', () => {
  it('cadeia válida de 3 elos passa', () => {
    expect(verifyHashChain(validChain())).toEqual({ ok: true })
  })

  it('cadeia de UM único elo passa (gênese sem antecessor a conferir)', () => {
    const single: HashChainRow[] = [buildRow({ seq: 0, riskScore: 22 }, null)]
    expect(verifyHashChain(single)).toEqual({ ok: true })
  })

  it('cadeia vazia passa', () => {
    expect(verifyHashChain([])).toEqual({ ok: true })
  })
})

describe('verifyHashChain — adulteração quebra a cadeia e aponta o elo', () => {
  it('alterar o CONTEÚDO de uma linha do meio quebra no índice do elo adulterado', () => {
    const chain = validChain()
    chain[1] = { ...chain[1], riskScore: 99 } // mantém o rowHash declarado antigo
    const result = verifyHashChain(chain)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('esperado quebra')
    expect(result.brokenIndex).toBe(1)
    expect(result.reason).toBe('ROW_HASH_MISMATCH')
    expect(result.expected).toBe(chain[1].rowHash)
    expect(result.actual).not.toBe(chain[1].rowHash)
  })

  it('alterar o prev_hash de uma linha quebra no índice daquele elo', () => {
    const chain = validChain()
    chain[2] = { ...chain[2], prevHash: 'hash-forjado' }
    const result = verifyHashChain(chain)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('esperado quebra')
    expect(result.brokenIndex).toBe(2)
    expect(result.reason).toBe('ROW_HASH_MISMATCH')
  })

  it('prev_hash que NÃO encadeia com o elo anterior quebra (elo órfão)', () => {
    const row0 = buildRow({ seq: 0 }, null)
    const row1 = buildRow({ seq: 1 }, row0.rowHash)
    // row2 é internamente consistente (rowHash bate) mas aponta para um prev inexistente.
    const row2 = buildRow({ seq: 2 }, 'deadbeef')
    const result = verifyHashChain([row0, row1, row2])
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('esperado quebra')
    expect(result.brokenIndex).toBe(2)
    expect(result.reason).toBe('PREV_HASH_MISMATCH')
    expect(result.expected).toBe(row1.rowHash)
    expect(result.actual).toBe('deadbeef')
  })

  it('remover um elo INTERMEDIÁRIO quebra o encadeamento no elo seguinte', () => {
    const [row0, row1, row2] = validChain()
    // Remove row1: row2 passa a suceder row0, mas seu prev_hash aponta para row1.
    const result = verifyHashChain([row0, row2])
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('esperado quebra')
    expect(result.brokenIndex).toBe(1)
    expect(result.reason).toBe('PREV_HASH_MISMATCH')
    expect(result.expected).toBe(row0.rowHash)
    expect(result.actual).toBe(row2.prevHash)
    expect(result.actual).toBe(row1.rowHash)
  })
})
