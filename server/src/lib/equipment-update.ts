/**
 * equipment-update.ts — correção dos dados de um equipamento ainda sem vistoria.
 *
 * Só `NEEDS_INITIAL_INSPECTION` pode mudar: depois da primeira vistoria a série e a marca
 * alimentam a antifraude (SERIAL_MISMATCH), o perfil e o dossiê, então viram imutáveis.
 */
import type { z } from 'zod'

import type { OracleEquipmentRow } from './oracle-app-reader'
import { isOracleUniqueViolation, type OracleAppStore } from './oracle-app-store'
import type { updateEquipmentSchema } from './validation'

export type EquipmentPatch = z.infer<typeof updateEquipmentSchema>

export type UpdateEquipmentOutcome = 'UPDATED' | 'LOCKED' | 'DUPLICATE_SERIAL'

export const EDITABLE_EQUIPMENT_STATUS = 'NEEDS_INITIAL_INSPECTION'

export async function updateEquipmentIdentity(
  store: Pick<OracleAppStore, 'withTransaction' | 'updateEquipmentIdentity'>,
  current: Pick<
    OracleEquipmentRow,
    'id' | 'status' | 'name' | 'type' | 'make' | 'model' | 'serialNumber' | 'fabricationYear' | 'totalOperatingHours'
  >,
  patch: EquipmentPatch,
): Promise<UpdateEquipmentOutcome> {
  if (current.status !== EDITABLE_EQUIPMENT_STATUS) return 'LOCKED'
  try {
    const applied = await store.withTransaction((tx) =>
      store.updateEquipmentIdentity(tx, {
        id: current.id,
        name: patch.name ?? current.name,
        type: patch.type ?? current.type,
        make: patch.make ?? current.make,
        model: patch.model ?? current.model,
        serialNumber: patch.serialNumber ?? current.serialNumber,
        fabricationYear: patch.fabricationYear ?? current.fabricationYear,
        totalOperatingHours: patch.totalOperatingHours === undefined ? current.totalOperatingHours : patch.totalOperatingHours,
      }),
    )
    return applied ? 'UPDATED' : 'LOCKED'
  } catch (err) {
    if (isOracleUniqueViolation(err)) return 'DUPLICATE_SERIAL'
    throw err
  }
}
