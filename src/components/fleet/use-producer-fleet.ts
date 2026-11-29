/**
 * use-producer-fleet.ts — fonte compartilhada da frota do produtor.
 *
 * O hook só transporta dados do backend. O perfil do ativo é buscado apenas
 * quando `hasProfile` vier marcado pelo servidor; o cliente não infere perfil
 * por 404 nem decide score, classificação ou elegibilidade do Selo.
 */
import { useAuth } from '@clerk/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient, isApiError, type Equipment, type EquipmentProfile } from '../../lib/api'
import { useFarm } from '../shell/FarmContext'

/** Teto de ids por request nos endpoints em lote (`.max(50)` no servidor). */
const BATCH_LIMIT = 50

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export interface ProducerFleetState {
  equipment: Equipment[]
  totalEquipments: number
  hasMore: boolean
  profiles: Record<string, EquipmentProfile>
  profilesLoading: boolean
  latestThumbnailUrls: Record<string, string>
  thumbnailsLoading: boolean
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}

export interface UseProducerFleetOptions {
  includeLateralPhotos?: boolean
  /**
   * Override do filtro de fazenda. `undefined` preserva o comportamento do produtor
   * (usa `currentFarmId` do FarmContext); `null` ignora o contexto e carrega todo o
   * escopo do backend, já limitado por `ctx.farmIds` (operador/revisor — S4).
   */
  farmIdOverride?: string | null
}

export function useProducerFleet({ includeLateralPhotos = true, farmIdOverride }: UseProducerFleetOptions = {}): ProducerFleetState {
  const { isSignedIn } = useAuth()
  const { currentFarmId, loading: farmsLoading } = useFarm()
  const effectiveFarmId = farmIdOverride !== undefined ? farmIdOverride : currentFarmId
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [totalEquipments, setTotalEquipments] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [profiles, setProfiles] = useState<Record<string, EquipmentProfile>>({})
  const [profilesLoading, setProfilesLoading] = useState(true)
  const [latestThumbnailUrls, setLatestThumbnailUrls] = useState<Record<string, string>>({})
  const [thumbnailsLoading, setThumbnailsLoading] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)

  const reload = useCallback(async () => {
    const currentRequest = ++requestId.current

    if (!isSignedIn || farmsLoading) {
      setEquipment([])
      setTotalEquipments(0)
      setHasMore(false)
      setProfiles({})
      setLatestThumbnailUrls({})
      setError(null)
      setProfilesLoading(Boolean(isSignedIn && farmsLoading))
      setThumbnailsLoading(Boolean(isSignedIn && farmsLoading))
      setLoading(Boolean(isSignedIn && farmsLoading))
      return
    }

    setLoading(true)
    setProfilesLoading(true)
    setThumbnailsLoading(true)
    setEquipment([])
    setTotalEquipments(0)
    setHasMore(false)
    setProfiles({})
    setLatestThumbnailUrls({})
    setError(null)

    try {
      const page = await apiClient.equipment.list(
        effectiveFarmId ? { pageSize: 100, farmId: effectiveFarmId } : { pageSize: 100 },
      )
      if (currentRequest !== requestId.current) return

      setEquipment(page.data)
      setTotalEquipments(page.total)
      setHasMore(page.hasMore)

      const withProfile = page.data.filter((item) => item.hasProfile)
      // Lote: N perfis em 1 request (antes era 1 GET por equipamento).
      const profilePromise =
        withProfile.length > 0
          ? Promise.all(
              chunk(
                withProfile.map((item) => item.id),
                BATCH_LIMIT,
              ).map((ids) =>
                apiClient.equipment
                  .profiles(ids)
                  .then((res) => res.profiles)
                  .catch(() => ({}) as Record<string, EquipmentProfile>),
              ),
            ).then((parts) => Object.assign({}, ...parts) as Record<string, EquipmentProfile>)
          : Promise.resolve({} as Record<string, EquipmentProfile>)

      // Miniatura: o servidor já aponta a evidência LATERAL_VIEW; assinamos em lote
      // (antes eram 3 requests por equipamento: vistorias + detalhe + signed-url).
      const thumbnailEvidence = includeLateralPhotos
        ? page.data
            .filter((item) => item.latestLateralEvidenceId)
            .map((item) => ({ equipmentId: item.id, evidenceId: item.latestLateralEvidenceId as string }))
        : []
      const thumbnailPromise =
        thumbnailEvidence.length > 0
          ? Promise.all(
              chunk(
                thumbnailEvidence.map((item) => item.evidenceId),
                BATCH_LIMIT,
              ).map((ids) =>
                apiClient.evidence
                  .signedUrls(ids)
                  .then((res) => res.urls)
                  .catch(() => ({}) as Record<string, string>),
              ),
            ).then((parts) => Object.assign({}, ...parts) as Record<string, string>)
          : Promise.resolve({} as Record<string, string>)

      const nextProfiles = await profilePromise
      if (currentRequest !== requestId.current) return

      setProfiles(nextProfiles)
      setProfilesLoading(false)
      setLoading(false)

      if (!includeLateralPhotos) return

      const signedUrls = await thumbnailPromise
      if (currentRequest !== requestId.current) return
      const nextThumbnailUrls: Record<string, string> = {}
      for (const item of thumbnailEvidence) {
        const url = signedUrls[item.evidenceId]
        if (url) nextThumbnailUrls[item.equipmentId] = url
      }
      setLatestThumbnailUrls(nextThumbnailUrls)
    } catch (err) {
      if (currentRequest !== requestId.current) return
      setError(isApiError(err) ? err.message : 'Não foi possível carregar a frota.')
      setEquipment([])
      setProfiles({})
      setLatestThumbnailUrls({})
    } finally {
      if (currentRequest === requestId.current) {
        setProfilesLoading(false)
        setThumbnailsLoading(false)
        setLoading(false)
      }
    }
  }, [effectiveFarmId, farmsLoading, includeLateralPhotos, isSignedIn])

  useEffect(() => {
    void reload()
  }, [reload])

  return {
    equipment,
    totalEquipments,
    hasMore,
    profiles,
    profilesLoading,
    latestThumbnailUrls,
    thumbnailsLoading,
    loading,
    error,
    reload,
  }
}
