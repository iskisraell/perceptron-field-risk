import { apiClient, type Inspection } from './api'

const PREFERRED_SLOTS = ['LATERAL_VIEW', 'FRONT_VIEW'] as const

/** Carrega a melhor evidência visual disponível para cada vistoria. */
export async function loadInspectionThumbnailUrls(
  inspections: Inspection[],
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    inspections.map(async (inspection) => {
      const evidence = PREFERRED_SLOTS.map((slot) =>
        (inspection.evidence ?? []).find((item) => item.slot === slot),
      ).find(Boolean)
      if (!evidence) return null

      try {
        const signed = await apiClient.evidence.signedUrl(evidence.id)
        return [inspection.id, signed.url] as const
      } catch {
        // A ausência da thumbnail não impede a leitura da linha do tempo.
        return null
      }
    }),
  )

  return Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null))
}
