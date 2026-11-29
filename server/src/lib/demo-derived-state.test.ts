import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { deriveFixtureMirrors } from '../../db/fixtures/demo/derived-state'

type FixtureEquipment = { key: string }
type FixtureInspection = { key: string; equipmentKey: string; occurredAt: string; status: string }

const equipment = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/equipment.json', import.meta.url), 'utf8')).equipment as FixtureEquipment[]
const inspections = JSON.parse(readFileSync(new URL('../../db/fixtures/demo/inspections.json', import.meta.url), 'utf8')).inspections as FixtureInspection[]

describe('demo fixture derived mirrors', () => {
  const mirrors = deriveFixtureMirrors(equipment, inspections)

  it('projects one deterministic mirror per fixture equipment', () => {
    expect(mirrors).toHaveLength(12)
    expect(new Set(mirrors.map((mirror) => mirror.equipmentId)).size).toBe(12)
    expect(mirrors.every((mirror) => mirror.currentProfileId)).toBe(true)
  })

  it('keeps the workflow status tied to the latest valid inspection', () => {
    expect(mirrors.find((mirror) => mirror.equipmentKey === 'eq-pa-carregadeira-938')?.status).toBe('APPROVED_SEAL')
    expect(mirrors.find((mirror) => mirror.equipmentKey === 'eq-ensiladeira-fx880')?.status).toBe('RE_INSPECTION_REQUESTED')
    expect(mirrors.find((mirror) => mirror.equipmentKey === 'eq-semeadeira-sh1400')?.status).toBe('APPROVED_SEAL')
  })

  it('projects the active seal and QR pair only for the two seal fixtures', () => {
    const sealed = mirrors.filter((mirror) => mirror.currentSealId !== null)
    expect(sealed.map((mirror) => mirror.equipmentKey).sort()).toEqual([
      'eq-plantadeira-tp4',
      'eq-trator-mf-6713',
    ])
    expect(sealed.every((mirror) => mirror.currentQrTokenId !== null)).toBe(true)
  })
})
