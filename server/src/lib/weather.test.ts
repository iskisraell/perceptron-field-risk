import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchHydricSnapshot, fetchWeatherSnapshot } from './weather'

function mockFetchJson(data: unknown) {
  return vi.fn().mockResolvedValue({ ok: true, json: async () => data })
}

describe('weather adapter (Open-Meteo)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('classifica chuva forte como CRITICAL', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchJson({
        current: { temperature_2m: 22, precipitation: 15, weather_code: 61, wind_speed_10m: 12 },
      }),
    )
    const snap = await fetchWeatherSnapshot(-23.5, -46.6)
    expect(snap.weatherRiskLevel).toBe('CRITICAL')
    expect(snap.precipitationMm).toBe(15)
    expect(snap.provider).toBe('open-meteo')
  })

  it('fail-safe: falha de rede → ATTENTION, nunca NORMAL', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
    const snap = await fetchWeatherSnapshot(-23.5, -46.6)
    expect(snap.weatherRiskLevel).toBe('ATTENTION')
  })

  it('hídrico: vazão alta → CRITICAL; sem dados → ATENCAO/UNAVAILABLE', async () => {
    vi.stubGlobal('fetch', mockFetchJson({ daily: { river_discharge: [4200] } }))
    const high = await fetchHydricSnapshot(-23.5, -46.6)
    expect(high.weatherRiskLevel).toBe('CRITICAL')
    expect(high.floodRisk).toBe('HIGH')

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
    const fail = await fetchHydricSnapshot(-23.5, -46.6)
    expect(fail.weatherRiskLevel).toBe('ATTENTION')
    expect(fail.floodRisk).toBe('UNAVAILABLE')
  })
})
