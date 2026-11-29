/**
 * use-farms-weather.ts — clima de todas as fazendas do escopo, não só a atual.
 * Reaproveita a mesma leitura/refresh de `use-farm-weather.ts`, uma por fazenda.
 */
import { useEffect, useState } from 'react'
import { apiClient, type Farm } from '../../lib/api'
import type { FarmWeatherState } from './use-farm-weather'

const RISK_ORDER = ['NORMAL', 'ATTENTION', 'CRITICAL']

function worseLevel(a: string | null, b: string | null): string | null {
  const idx = Math.max(a ? RISK_ORDER.indexOf(a) : -1, b ? RISK_ORDER.indexOf(b) : -1)
  return idx < 0 ? null : RISK_ORDER[idx]
}

export interface FarmWeatherRow {
  farmId: string
  farmName: string
  state: FarmWeatherState | null
}

export function useFarmsWeather(farms: Farm[]): { rows: FarmWeatherRow[]; loading: boolean } {
  const [rows, setRows] = useState<FarmWeatherRow[]>([])
  const [loading, setLoading] = useState(true)
  const farmIds = farms.map((farm) => farm.id).join(',')

  useEffect(() => {
    if (farms.length === 0) {
      setRows([])
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)

    void (async () => {
      const results = await Promise.allSettled(
        farms.map(async (farm) => {
          const data = await apiClient.context.weather(farm.id)
          if (data.weather || data.hydric) {
            return {
              farmId: farm.id,
              farmName: farm.name,
              state: {
                tempC: data.weather?.tempC ?? null,
                precipitationMm: data.weather?.precipitationMm ?? null,
                windGustKmh: data.weather?.windGustKmh ?? null,
                riskLevel: worseLevel(data.weather?.riskLevel ?? null, data.hydric?.riskLevel ?? null),
                floodRisk: data.hydric?.floodRisk ?? null,
                riverDischarge: data.hydric?.riverDischarge ?? null,
                fetchedAt: data.weather?.fetchedAt ?? data.hydric?.fetchedAt ?? null,
              },
            }
          }
          // Sem snapshot ainda para essa fazenda — busca e persiste uma leitura real agora,
          // mesmo comportamento que o antigo useFarmWeather tinha por fazenda única.
          const refreshed = await apiClient.context.refresh({ farmId: farm.id })
          return {
            farmId: farm.id,
            farmName: farm.name,
            state: {
              tempC: refreshed.weather.tempC ?? null,
              precipitationMm: refreshed.weather.precipitationMm ?? null,
              windGustKmh: refreshed.weather.windGustKmh ?? null,
              riskLevel: worseLevel(refreshed.weather.weatherRiskLevel, refreshed.hydric.weatherRiskLevel),
              floodRisk: refreshed.hydric.floodRisk,
              riverDischarge: refreshed.hydric.riverDischarge ?? null,
              fetchedAt: refreshed.weather.fetchedAt,
            },
          }
        }),
      )
      if (cancelled) return
      setRows(results.map((result, index) => (result.status === 'fulfilled' ? result.value : { farmId: farms[index].id, farmName: farms[index].name, state: null })))
      setLoading(false)
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmIds])

  return { rows, loading }
}
