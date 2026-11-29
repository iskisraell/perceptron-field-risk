import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { deriveEquipmentStatus } from '../../db/fixtures/demo/derive'

type FixtureEquipment = { key: string; status?: string }
type FixtureInspection = { equipmentKey: string; occurredAt: string; status: string }

const equipment = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/equipment.json', import.meta.url), 'utf8')).equipment as FixtureEquipment[]
const inspections = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/inspections.json', import.meta.url), 'utf8')).inspections as FixtureInspection[]

describe('demo fixture derived equipment state', () => {
  it('does not duplicate equipment status in the equipment source file', () => {
    expect(equipment.every((item) => item.status === undefined)).toBe(true)
  })

  it('projects each equipment status from its latest valid inspection', () => {
    for (const item of equipment) {
      const itemInspections = inspections.filter((inspection) => inspection.equipmentKey === item.key)
      expect(deriveEquipmentStatus(itemInspections)).toBe(
        itemInspections
          .filter((inspection) => inspection.status !== 'PROCESSING_FAILED')
          .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0]?.status ?? 'NEEDS_INITIAL_INSPECTION',
      )
    }
  })

  it('does not let a processing failure erase the last valid projection', () => {
    expect(
      deriveEquipmentStatus([
        { occurredAt: '2026-01-01T00:00:00Z', status: 'APPROVED_SEAL' },
        { occurredAt: '2026-02-01T00:00:00Z', status: 'PROCESSING_FAILED' },
      ]),
    ).toBe('APPROVED_SEAL')
  })

  it('falls back to first inspection state when no valid event exists', () => {
    expect(deriveEquipmentStatus([{ occurredAt: '2026-02-01T00:00:00Z', status: 'PROCESSING_FAILED' }])).toBe(
      'NEEDS_INITIAL_INSPECTION',
    )
  })
})
