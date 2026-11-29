/**
 * serialize.test.ts — serializadores (lib/serialize.ts).
 *
 * Cobre o contrato novo de `Equipment.hasProfile`: booleano EXPLÍCITO de
 * disponibilidade do perfil, derivado somente de `row.currentProfileId != null`.
 * O cliente decide por este campo (NUNCA por inferência de 404 do profile).
 */
import { describe, expect, it } from 'vitest'

import { serializeEquipment, serializeFarm, type EquipmentRow, type FarmRow } from './serialize'

function equipmentRow(overrides: Partial<EquipmentRow>): EquipmentRow {
  return {
    id: 'eq-1',
    organizationId: 'org-1',
    currentFarmId: 'farm-1',
    name: 'Colheitadeira',
    type: 'COLHEDORA',
    make: 'John Deere',
    model: 'S790',
    serialNumber: 'JD-S790-0001',
    fabricationYear: 2022,
    totalOperatingHours: null,
    operationModeDefault: 'CAMPO',
    status: 'APPROVED_SEAL',
    currentProfileId: null,
    currentSealId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

describe('serializeEquipment.hasProfile', () => {
  it('false quando current_profile_id é nulo (perfil ainda não gerado)', () => {
    const dto = serializeEquipment(equipmentRow({ currentProfileId: null }))
    expect(dto.hasProfile).toBe(false)
  })

  it('true quando current_profile_id aponta para um perfil', () => {
    const dto = serializeEquipment(equipmentRow({ currentProfileId: 'prof-abc' }))
    expect(dto.hasProfile).toBe(true)
  })

  it('não deriva de nenhum outro campo da linha', () => {
    // status APPROVED_SEAL com perfil nulo continua `false` — selo ≠ perfil gerado.
    const dto = serializeEquipment(equipmentRow({ currentProfileId: null, status: 'APPROVED_SEAL' }))
    expect(dto.hasProfile).toBe(false)
  })

  it('expone a quantidade de vistorias do usuario atual sem inferencia do status', () => {
    const dto = serializeEquipment(equipmentRow({ status: 'NEEDS_INITIAL_INSPECTION' }), { myInspectionCount: 2 })
    expect(dto.myInspectionCount).toBe(2)
  })
})

describe('serializeEquipment.latestLateralEvidenceId', () => {
  it('default null quando a lista não passa a evidência da miniatura', () => {
    expect(serializeEquipment(equipmentRow({})).latestLateralEvidenceId).toBeNull()
  })

  it('presente quando a query em lote encontra a capa LATERAL_VIEW', () => {
    const dto = serializeEquipment(equipmentRow({}), { latestLateralEvidenceId: 'ev-lateral-1' })
    expect(dto.latestLateralEvidenceId).toBe('ev-lateral-1')
  })
})

function farmRow(overrides: Partial<FarmRow> = {}): FarmRow {
  return {
    id: 'farm-1',
    organizationId: 'org-1',
    name: 'Fazenda Boa Vista',
    city: 'Ribeirão Preto',
    uf: 'SP',
    region: null,
    cep: null,
    lat: null,
    lng: null,
    cropType: null,
    active: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

describe('serializeFarm geofence embutida', () => {
  it('default false/null quando a lista não consulta cerca', () => {
    const dto = serializeFarm(farmRow())
    expect(dto.hasGeofence).toBe(false)
    expect(dto.geofenceVersion).toBeNull()
  })

  it('expõe hasGeofence e a versão da cerca ativa', () => {
    const dto = serializeFarm(farmRow(), { hasGeofence: true, geofenceVersion: 5 })
    expect(dto.hasGeofence).toBe(true)
    expect(dto.geofenceVersion).toBe(5)
  })
})
