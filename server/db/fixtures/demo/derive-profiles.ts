import { detUuid } from './ids'

export type ProfileFixtureInspection = {
  key: string
  equipmentKey: string
  occurredAt: string
  status: string
}

export type DerivedProfileRow = {
  inspectionKey: string
  profileId: string
  profileIndex: number
  supersededBy: string | null
}

export type DerivedProfileChain<T extends ProfileFixtureInspection = ProfileFixtureInspection> = {
  inspections: T[]
  rows: DerivedProfileRow[]
  currentProfileId: string | null
}

/** Pure projection shared by fixture loading and fixture tests. */
export function deriveProfileChain<T extends ProfileFixtureInspection>(
  equipmentKey: string,
  inspections: readonly T[],
): DerivedProfileChain<T> {
  const ordered = inspections
    .filter((inspection) => inspection.equipmentKey === equipmentKey && inspection.status !== 'PROCESSING_FAILED')
    .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
  const profileIds = ordered.map((_, index) => detUuid('profiles', `${equipmentKey}:${index + 1}`))
  const rows = ordered.map((inspection, index) => ({
    inspectionKey: inspection.key,
    profileId: profileIds[index],
    profileIndex: index + 1,
    supersededBy: profileIds[index + 1] ?? null,
  }))

  return {
    inspections: ordered,
    rows,
    currentProfileId: profileIds[profileIds.length - 1] ?? null,
  }
}
