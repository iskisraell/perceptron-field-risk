import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { deriveProfileChain } from '../../db/fixtures/demo/derive-profiles'

type FixtureEquipment = { key: string }
type FixtureInspection = { key: string; equipmentKey: string; occurredAt: string; status: string }

const equipment = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/equipment.json', import.meta.url), 'utf8')).equipment as FixtureEquipment[]
const inspections = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/inspections.json', import.meta.url), 'utf8')).inspections as FixtureInspection[]

describe('demo profile chain', () => {
  it('derives one ordered profile per valid inspection and one current profile', () => {
    for (const item of equipment) {
      const chain = deriveProfileChain(item.key, inspections)

      expect(chain.rows).toHaveLength(chain.inspections.length)
      expect(chain.currentProfileId).toBe(chain.rows.at(-1)?.profileId ?? null)
      expect(chain.rows.filter((row) => row.supersededBy === null)).toHaveLength(1)
      expect(chain.rows.slice(0, -1).every((row, index) => row.supersededBy === chain.rows[index + 1]?.profileId)).toBe(true)
    }
  })

  it('excludes processing failures from the materialized profile chain', () => {
    const chain = deriveProfileChain('eq-semeadeira-sh1400', inspections)
    expect(chain.inspections.some((inspection) => inspection.status === 'PROCESSING_FAILED')).toBe(false)
  })
})
