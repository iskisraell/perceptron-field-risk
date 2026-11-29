/**
 * use-farm-weather.ts — snapshot de clima/hídrico de uma fazenda (Dashboard).
 *
 * Fonte única para `WeatherPanel` e `RiskFactorsPanel`, evitando duas chamadas
 * separadas ao mesmo dado. Lê `apiClient.context.weather`; sem snapshot ainda,
 * busca e persiste uma leitura real uma única vez via `apiClient.context.refresh`.
 */
import { useEffect, useState } from 'react'
import { apiClient, isApiError } from '../../lib/api'

export interface FarmWeatherState {
  tempC: number | null
  precipitationMm: number | null
  windGustKmh: number | null
  /** Pior entre `weather.riskLevel` e `hydric.riskLevel` (NORMAL/ATTENTION/CRITICAL). */
  riskLevel: string | null
  floodRisk: string | null
  riverDischarge: number | null
  fetchedAt: string | null
}

const RISK_ORDER = ['NORMAL', 'ATTENTION', 'CRITICAL']

function worseLevel(a: string | null, b: string | null): string | null {
  const idx = Math.max(a ? RISK_ORDER.indexOf(a) : -1, b ? RISK_ORDER.indexOf(b) : -1)
  return idx < 0 ? null : RISK_ORDER[idx]
}

export function useFarmWeather(farmId: string | null): { state: FarmWeatherState | null; loading: boolean; error: string | null } {
  const [state, setState] = useState<FarmWeatherState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!farmId) {
      setState(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)

    void (async () => {
      try {
        const data = await apiClient.context.weather(farmId)
        if (data.weather || data.hydric) {
          if (!cancelled) {
            setState({
              tempC: data.weather?.tempC ?? null,
              precipitationMm: data.weather?.precipitationMm ?? null,
              windGustKmh: data.weather?.windGustKmh ?? null,
              riskLevel: worseLevel(data.weather?.riskLevel ?? null, data.hydric?.riskLevel ?? null),
              floodRisk: data.hydric?.floodRisk ?? null,
              riverDischarge: data.hydric?.riverDischarge ?? null,
              fetchedAt: data.weather?.fetchedAt ?? data.hydric?.fetchedAt ?? null,
            })
          }
          return
        }

        const refreshed = await apiClient.context.refresh({ farmId })
        if (!cancelled) {
          setState({
            tempC: refreshed.weather.tempC ?? null,
            precipitationMm: refreshed.weather.precipitationMm ?? null,
            windGustKmh: refreshed.weather.windGustKmh ?? null,
            riskLevel: worseLevel(refreshed.weather.weatherRiskLevel, refreshed.hydric.weatherRiskLevel),
            floodRisk: refreshed.hydric.floodRisk,
            riverDischarge: refreshed.hydric.riverDischarge ?? null,
            fetchedAt: refreshed.weather.fetchedAt,
          })
        }
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Não foi possível carregar o clima da fazenda.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [farmId])

  return { state, loading, error }
}
