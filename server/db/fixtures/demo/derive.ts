export const DERIVED_EQUIPMENT_STATUSES = [
  'NEEDS_INITIAL_INSPECTION',
  'PENDING_REVIEW',
  'APPROVED_SEAL',
  'REJECTED',
  'RE_INSPECTION_REQUESTED',
  'SEAL_EXPIRED',
] as const

export type DerivedEquipmentStatus = (typeof DERIVED_EQUIPMENT_STATUSES)[number]

type FixtureInspection = {
  occurredAt: string
  status: string
}

const EQUIPMENT_STATUS_SET = new Set<string>(DERIVED_EQUIPMENT_STATUSES)

/**
 * Equipment.status is a projection of the latest valid inspection workflow.
 * PROCESSING_FAILED is not an equipment state, so it cannot replace the last
 * valid projection. With no valid event, the equipment needs its first visit.
 */
export function deriveEquipmentStatus(inspections: readonly FixtureInspection[]): DerivedEquipmentStatus {
  const latest = [...inspections]
    .filter((inspection) => inspection.status !== 'PROCESSING_FAILED')
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0]

  if (!latest || !EQUIPMENT_STATUS_SET.has(latest.status)) return 'NEEDS_INITIAL_INSPECTION'
  return latest.status as DerivedEquipmentStatus
}
