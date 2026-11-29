/**
 * use-farms-forecast.ts — previsão pública (Open-Meteo) de várias fazendas.
 *
 * `use-farm-forecast.ts` responde por uma fazenda só (visão de fazenda única).
 * A leitura de Clima & Operação precisa comparar fazendas entre si — quem vai
 * pegar chuva primeiro, onde estão as máquinas — então busca a previsão de
 * todas as fazendas do escopo, uma requisição por fazenda, tolerando falha
 * individual (Promise.allSettled): uma fazenda sem previsão não derruba a página.
 */
import { useEffect, useState } from 'react'
import { apiClient, type Farm } from '../../lib/api'
import type { ForecastDayState } from '../overview/use-farm-forecast'

/** Teto de fazendas consultadas por vez — evita disparar dezenas de requisições
 * simultâneas em um portfólio grande. Acima disso, a página segue com a amostra. */
const MAX_FARMS = 12

export interface FarmsForecastState {
  byFarm: Record<string, ForecastDayState[]>
  loading: boolean
  /** Quantas fazendas realmente tiveram previsão lida — a UI mostra a amostra. */
  sampleSize: number
}

export function useFarmsForecast(farms: Farm[]): FarmsForecastState {
  const [state, setState] = useState<FarmsForecastState>({ byFarm: {}, loading: true, sampleSize: 0 })
  const farmIds = farms.map((farm) => farm.id).join(',')

  useEffect(() => {
    if (farms.length === 0) {
      setState({ byFarm: {}, loading: false, sampleSize: 0 })
      return
    }
    let cancelled = false
    setState((current) => ({ ...current, loading: true }))

    const scope = farms.slice(0, MAX_FARMS)
    void (async () => {
      const results = await Promise.allSettled(scope.map((farm) => apiClient.context.forecast(farm.id)))
      if (cancelled) return

      const byFarm: Record<string, ForecastDayState[]> = {}
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return
        byFarm[scope[index].id] = result.value.forecast.days.map((day) => ({
          date: day.date,
          tempMaxC: day.tempMaxC,
          tempMinC: day.tempMinC,
          precipitationSumMm: day.precipitationSumMm,
          windGustMaxKmh: day.windGustMaxKmh,
          riskLevel: day.weatherRiskLevel,
        }))
      })
      setState({ byFarm, loading: false, sampleSize: Object.keys(byFarm).length })
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmIds])

  return state
}
