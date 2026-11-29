/**
 * seal-service.test.ts — testes de borda da expiração de selos (P1).
 *
 * Cobre a política de vencimento (C4/D2): valid_until = occurred_at + 12m e o
 * predicado de expiração nas bordas exatas. Unit-only (sem banco), coerente com o
 * harness vitest atual (analytics.test.ts). `isSealExpired` vive em `seal-expiry.ts`
 * (S9: a emissão/expiração foi portada para o store Oracle).
 */
import { describe, expect, it } from 'vitest'

import { isSealExpired } from './seal-expiry'

const HOUR = 60 * 60 * 1000
const SEC = 1000

describe('isSealExpired — borda de valid_until (C4/D2)', () => {
  // Ocorrência de referência; selo emitido a partir dela. valid_until = occurred_at + 12m.
  const validUntil = new Date('2027-01-15T10:00:00Z') // +12 meses (mesmo dia/hora)

  it('não expira com valid_until no futuro (ex.: 11m59s antes do limite)', () => {
    const now = new Date(validUntil.getTime() - 1 * SEC) // 11m59s após ocorrência
    expect(isSealExpired(validUntil, now)).toBe(false)
  })

  it('expira exatamente no limite (valid_until == now, 12m)', () => {
    const now = new Date(validUntil.getTime()) // exatamente 12m
    expect(isSealExpired(validUntil, now)).toBe(true)
  })

  it('expira com valid_until no passado (ex.: 12m1s)', () => {
    const now = new Date(validUntil.getTime() + 1 * SEC) // 12m1s
    expect(isSealExpired(validUntil, now)).toBe(true)
  })

  it('expira bem além do limite (anos depois)', () => {
    const now = new Date(validUntil.getTime() + 365 * 24 * HOUR)
    expect(isSealExpired(validUntil, now)).toBe(true)
  })

  it('não expira antes do vencimento (day default = agora no futuro próximo)', () => {
    const farFuture = new Date(Date.now() + 365 * 24 * HOUR)
    expect(isSealExpired(farFuture)).toBe(false)
  })
})
