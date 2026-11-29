import { describe, expect, it } from 'vitest'

import { DEMO_SEAL_DEFINITIONS, deriveDemoSealProjection } from '../../db/fixtures/demo/seal-fixture'

describe('demo seal and QR projection', () => {
  it('keeps QR activity, validity and hash chain derived from the certificate definition', () => {
    const occurredAt = new Date('2026-03-10T11:45:00.000Z')
    const expired = deriveDemoSealProjection(DEMO_SEAL_DEFINITIONS[0], occurredAt)
    const active = deriveDemoSealProjection(DEMO_SEAL_DEFINITIONS[1], occurredAt)

    expect(expired.qrActive).toBe(false)
    expect(active.qrActive).toBe(true)
    expect(active.validUntil.toISOString()).toBe('2027-03-10T11:45:00.000Z')
    expect(active.prevSealHash).toBe(expired.sealHash)
    expect(active.sealId).not.toBe(expired.sealId)
    expect(active.qrTokenId).not.toBe(expired.qrTokenId)
  })
})
