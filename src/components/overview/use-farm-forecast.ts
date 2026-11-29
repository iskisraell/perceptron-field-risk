/**
 * use-farm-forecast.ts — previsão pública de 15 dias (Open-Meteo) pra uma fazenda,
 * pra planejamento. Só busca quando `farmId` está definido (visão de fazenda única).
 */
import { useEffect, useState } from 'react'
import { apiClient, isApiError } from '../../lib/api'

export interface ForecastDayState {
  date: string
  tempMaxC?: number
  tempMinC?: number
  precipitationSumMm?: number
  windGustMaxKmh?: number
  riskLevel: string
}

export function useFarmForecast(farmId: string | null): { days: ForecastDayState[]; loading: boolean; error: string | null } {
  const [days, setDays] = useState<ForecastDayState[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!farmId) {
      setDays([])
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const data = await apiClient.context.forecast(farmId)
        if (cancelled) return
        setDays(
          data.forecast.days.map((day) => ({
            date: day.date,
            tempMaxC: day.tempMaxC,
            tempMinC: day.tempMinC,
            precipitationSumMm: day.precipitationSumMm,
            windGustMaxKmh: day.windGustMaxKmh,
            riskLevel: day.weatherRiskLevel,
          })),
        )
      } catch (err) {
        if (cancelled) return
        setDays([])
        setError(isApiError(err) ? `${err.status} ${err.code}: ${err.message}` : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [farmId])

  return { days, loading, error }
}
