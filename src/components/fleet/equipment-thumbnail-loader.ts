import { apiClient, type Inspection } from '../../lib/api'

const THUMBNAIL_SLOT = 'LATERAL_VIEW'

/** Resolve a signed URL for the first thumbnail-bearing inspection in API order (newest first). */
export async function resolveLatestEquipmentThumbnailUrl(inspections: Inspection[]): Promise<string | null> {
  const evidence = inspections
    .flatMap((inspection) => inspection.evidence ?? [])
    .find((item) => item.slot === THUMBNAIL_SLOT)

  if (!evidence) return null

  const signedUrl = await apiClient.evidence.signedUrl(evidence.id)
  return signedUrl.url
}

/** Load the same latest lateral evidence used by the fleet cards. */
export async function loadLatestEquipmentThumbnailUrl(equipmentId: string): Promise<string | null> {
  const page = await apiClient.equipment.inspections(equipmentId, { pageSize: 1 })
  const latestInspection = page.data[0]
  if (!latestInspection) return null

  const detail = await apiClient.inspections.get(latestInspection.id)
  return resolveLatestEquipmentThumbnailUrl([detail])
}
