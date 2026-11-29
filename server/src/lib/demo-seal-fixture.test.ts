import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { DEMO_SEAL_DEFINITIONS, validateDemoSealDefinitions } from '../../db/fixtures/demo/seal-fixture'

type FixtureInspection = {
  key: string
  equipmentKey: string
  status: string
  reviewer?: unknown
}

const equipment = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/equipment.json', import.meta.url), 'utf8')).equipment as Array<{ key: string }>
const inspections = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/inspections.json', import.meta.url), 'utf8')).inspections as FixtureInspection[]

describe('demo seal fixture chain', () => {
  it('keeps every certificate anchored to an approved inspection of the same equipment', () => {
    expect(validateDemoSealDefinitions(equipment.map((item) => item.key), inspections)).toEqual([])
  })

  it('keeps one active certificate per equipment and preserves both demo scenarios', () => {
    expect(DEMO_SEAL_DEFINITIONS.filter((definition) => definition.status === 'ACTIVE')).toHaveLength(2)
    expect(new Set(DEMO_SEAL_DEFINITIONS.filter((definition) => definition.status === 'ACTIVE').map((definition) => definition.equipmentKey)).size).toBe(2)
  })

  it('rejects cross-equipment, duplicated-active, and gapped chains', () => {
    const invalid = [
      { equipmentKey: 'eq-trator-mf-6713', sourceInspectionKey: 'tp4-2024-10', status: 'ACTIVE' as const, index: 0 },
      { equipmentKey: 'eq-trator-mf-6713', sourceInspectionKey: 'mf6713-2024-09', status: 'ACTIVE' as const, index: 2 },
    ]
    const errors = validateDemoSealDefinitions(equipment.map((item) => item.key), inspections, invalid)

    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('outro equipamento'),
      expect.stringContaining('mais de um selo ACTIVE'),
      expect.stringContaining('índices não sequenciais'),
    ]))
  })
})
