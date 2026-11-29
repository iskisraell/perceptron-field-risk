import { describe, expect, it } from 'vitest'

import { deriveAntiFraudFacts } from './pipeline-oracle'

const GPS = { lat: -22.5, lng: -47.5, accuracyM: 10 }

/** Fatos antifraude derivados do lote de evidência da vistoria (S5a/S5b). */
describe('deriveAntiFraudFacts', () => {
  it('sem duplicata: phashes distantes não geram PHASH_DUPLICATE', () => {
    const facts = deriveAntiFraudFacts({
      equipmentSerial: 'ABC1',
      declaredGps: GPS,
      evidence: [
        { id: 'e1', phash: '0000000000000000' },
        { id: 'e2', phash: 'ffffffffffffffff' },
      ],
    })
    expect(facts).toEqual([])
  })

  it('phash idêntico entre evidências do lote gera PHASH_DUPLICATE', () => {
    const facts = deriveAntiFraudFacts({
      equipmentSerial: 'ABC1',
      declaredGps: GPS,
      evidence: [
        { id: 'e1', phash: '8080000000800000' },
        { id: 'e2', phash: '8080000000800000' },
      ],
    })
    expect(facts).toHaveLength(1)
    expect(facts[0].type).toBe('PHASH_DUPLICATE')
  })

  it('a evidência não é comparada com ela mesma', () => {
    const facts = deriveAntiFraudFacts({
      equipmentSerial: 'ABC1',
      declaredGps: GPS,
      evidence: [{ id: 'e1', phash: '8080000000800000' }],
    })
    expect(facts).toEqual([])
  })

  it('evidência sem phash é ignorada, sem quebrar', () => {
    const facts = deriveAntiFraudFacts({
      equipmentSerial: 'ABC1',
      declaredGps: GPS,
      evidence: [{ id: 'e1', phash: null }, { id: 'e2' }, {}],
    })
    expect(facts).toEqual([])
  })

  it('serial e GPS divergentes continuam sendo detectados junto da duplicata', () => {
    const facts = deriveAntiFraudFacts({
      equipmentSerial: 'ABC1',
      declaredGps: GPS,
      evidence: [
        { id: 'e1', phash: '8080000000800000', exifDeclared: { serial: 'ZZZ9', gps: { lat: -10, lng: -10 } } },
        { id: 'e2', phash: '8080000000800000' },
      ],
    })
    const types = facts.map((f) => f.type)
    expect(types).toContain('SERIAL_MISMATCH')
    expect(types).toContain('GPS_DIVERGENT')
    expect(types).toContain('PHASH_DUPLICATE')
  })
})
