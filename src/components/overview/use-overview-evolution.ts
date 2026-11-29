/** Carrega uma série macro da frota. A API agrega o risco e devolve os outliers. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient, isApiError, type FleetEvolution } from '../../lib/api'

export interface OverviewEvolutionState {
  data: FleetEvolution | null
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}

export function useOverviewEvolution(range?: { from?: string; to?: string }): OverviewEvolutionState {
  const [data, setData] = useState<FleetEvolution | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)
  const from = range?.from
  const to = range?.to

  const reload = useCallback(async () => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError(null)
    setData(null)

    try {
      const nextData = await apiClient.analytics.fleetEvolution({ from, to })
      if (currentRequest !== requestId.current) return
      setData(nextData)
    } catch (err) {
      if (currentRequest !== requestId.current) return
      setError(isApiError(err) ? err.message : 'Não foi possível carregar a evolução da frota.')
    } finally {
      if (currentRequest === requestId.current) setLoading(false)
    }
  }, [from, to])

  useEffect(() => {
    void reload()
  }, [reload])

  return { data, loading, error, reload }
}
