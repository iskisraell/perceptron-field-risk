/**
 * use-planting-window.ts — próxima janela de plantio indicada (ZARC/MAPA) pra
 * fazenda, cruzando cultura + município. Real, mas estático (não é previsão do
 * tempo): só busca quando a fazenda tem cropType cadastrado.
 */
import { useEffect, useState } from 'react'
import { apiClient, isApiError } from '../../lib/api'

export interface PlantingWindowState {
  cropName: string
  riskLevel: number
  windowLabel: string
  portaria: string
  isCurrentlyInWindow: boolean
  startsInDays: number
  windowStart: string
  windowEnd: string
  windowStartDec: number
  windowEndDec: number
  source: string
  sourceUrl: string
  safra: string
}

export function usePlantingWindow(farmId: string | null): { window: PlantingWindowState | null; loading: boolean; error: string | null } {
  const [window_, setWindow] = useState<PlantingWindowState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!farmId) {
      setWindow(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const data = await apiClient.context.plantingWindow(farmId)
        if (!cancelled) setWindow(data.window)
      } catch (err) {
        if (cancelled) return
        setWindow(null)
        setError(isApiError(err) ? `${err.status} ${err.code}: ${err.message}` : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [farmId])

  return { window: window_, loading, error }
}
