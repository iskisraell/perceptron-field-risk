import { deriveEquipmentStatus, type DerivedEquipmentStatus } from './derive'
import { deriveProfileChain } from './derive-profiles'
import { DEMO_SEAL_DEFINITIONS, deriveDemoSealProjection } from './seal-fixture'
import { detUuid } from './ids'

export type FixtureEquipmentInput = { key: string }

export type FixtureInspectionInput = {
  key: string
  equipmentKey: string
  occurredAt: string
  status: string
}

export type DerivedFixtureMirror = {
  equipmentKey: string
  equipmentId: string
  status: DerivedEquipmentStatus
  currentProfileId: string | null
  currentSealId: string | null
  currentQrTokenId: string | null
}

/**
 * Projeta os espelhos determinísticos do fixture sem consultar nem mutar o DB.
 * O mesmo contrato é usado pela auditoria e pelos testes para evitar que a
 * reconciliação invente um estado diferente do loader.
 */
export function deriveFixtureMirrors(
  equipment: readonly FixtureEquipmentInput[],
  inspections: readonly FixtureInspectionInput[],
): DerivedFixtureMirror[] {
  return equipment.map((item) => {
    const itemInspections = inspections.filter((inspection) => inspection.equipmentKey === item.key)
    const profileChain = deriveProfileChain(item.key, inspections)
    const activeSeal = DEMO_SEAL_DEFINITIONS.find(
      (definition) => definition.equipmentKey === item.key && definition.status === 'ACTIVE',
    )
    const sourceInspection = activeSeal
      ? itemInspections.find((inspection) => inspection.key === activeSeal.sourceInspectionKey)
      : undefined
    const projection = activeSeal && sourceInspection
      ? deriveDemoSealProjection(activeSeal, new Date(sourceInspection.occurredAt))
      : null

    return {
      equipmentKey: item.key,
      equipmentId: detUuid('equipment', item.key),
      status: deriveEquipmentStatus(itemInspections),
      currentProfileId: profileChain.currentProfileId,
      currentSealId: projection?.sealId ?? null,
      currentQrTokenId: projection?.qrTokenId ?? null,
    }
  })
}
