/**
 * weather.ts — adapters climático/hídrico (S6).
 *
 * Open-Meteo é o adapter primário (gratuito, sem key para uso não-comercial):
 * - clima: `https://api.open-meteo.com/v1/forecast` (current weather);
 * - inundação: `https://flood-api.open-meteo.com/v1/flood` (baseado em GloFAS,
 *   river_discharge em m³/s).
 *
 * Fail-safe (contrato local): sem dados → `ATTENTION` (ATENCAO), nunca `NORMAL`.
 * Nenhum score paralelo é criado — o risco climático alimenta o eixo de contexto
 * e os alertas operacionais (ADR-0004).
 */

import type { WeatherRiskLevel } from '../types/contracts'

export interface WeatherSnapshot {
  provider: 'open-meteo'
  fetchedAt: string
  tempC?: number
  humidityPct?: number
  windSpeedKmh?: number
  windGustKmh?: number
  precipitationMm?: number
  weatherCode?: number
  weatherRiskLevel: WeatherRiskLevel
}

export interface HydricSnapshot {
  provider: 'open-meteo-flood'
  fetchedAt: string
  /** Vazão fluvial em m³/s (GloFAS). */
  riverDischarge?: number
  floodRisk: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNAVAILABLE'
  weatherRiskLevel: WeatherRiskLevel
}

const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast'
const FLOOD_URL = 'https://flood-api.open-meteo.com/v1/flood'

async function fetchJson(url: string, timeoutMs = 8000): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as Record<string, unknown>
  } finally {
    clearTimeout(timeout)
  }
}

interface CurrentWeather {
  temperature_2m?: number
  relative_humidity_2m?: number
  precipitation?: number
  weather_code?: number
  wind_speed_10m?: number
  wind_gusts_10m?: number
}

/**
 * Classifica o risco climático normalizado. Regras heurísticas:
 * chuva forte (≥10mm/h), rajada ≥70km/h → CRITICAL; chuva leve, vento ≥40km/h → ATTENTION.
 */
function classifyWeather(c: CurrentWeather): WeatherRiskLevel {
  if ((c.precipitation != null && c.precipitation >= 10) || (c.wind_gusts_10m != null && c.wind_gusts_10m >= 70)) {
    return 'CRITICAL'
  }
  if ((c.precipitation != null && c.precipitation > 0) || (c.wind_speed_10m != null && c.wind_speed_10m >= 40)) {
    return 'ATTENTION'
  }
  return 'NORMAL'
}

/** Busca o clima atual de um ponto (fail-safe: erro → ATTENTION). */
export async function fetchWeatherSnapshot(lat: number, lng: number): Promise<WeatherSnapshot> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_gusts_10m',
    timezone: 'UTC',
  })
  try {
    const data = await fetchJson(`${WEATHER_URL}?${params.toString()}`)
    const c = (data.current ?? {}) as CurrentWeather
    return {
      provider: 'open-meteo',
      fetchedAt: new Date().toISOString(),
      tempC: c.temperature_2m,
      humidityPct: c.relative_humidity_2m,
      precipitationMm: c.precipitation,
      weatherCode: c.weather_code,
      windSpeedKmh: c.wind_speed_10m,
      windGustKmh: c.wind_gusts_10m,
      weatherRiskLevel: classifyWeather(c),
    }
  } catch (err) {
    console.error('[weather] fetch clima falhou', err)
    return { provider: 'open-meteo', fetchedAt: new Date().toISOString(), weatherRiskLevel: 'ATTENTION' }
  }
}

export interface ForecastDay {
  date: string
  tempMaxC?: number
  tempMinC?: number
  precipitationSumMm?: number
  windGustMaxKmh?: number
  weatherRiskLevel: WeatherRiskLevel
}

export interface WeatherForecast {
  provider: 'open-meteo'
  fetchedAt: string
  days: ForecastDay[]
}

interface DailyForecast {
  time?: string[]
  temperature_2m_max?: (number | null)[]
  temperature_2m_min?: (number | null)[]
  precipitation_sum?: (number | null)[]
  wind_gusts_10m_max?: (number | null)[]
}

/** Classifica o risco diário com a mesma heurística do clima atual (chuva/vento). */
function classifyForecastDay(precipitation: number | null | undefined, windGust: number | null | undefined): WeatherRiskLevel {
  if ((precipitation != null && precipitation >= 20) || (windGust != null && windGust >= 70)) return 'CRITICAL'
  if ((precipitation != null && precipitation > 0) || (windGust != null && windGust >= 40)) return 'ATTENTION'
  return 'NORMAL'
}

/**
 * Previsão diária pros próximos dias (padrão 15), pra planejamento — não persistida
 * (muda a cada chamada real da Open-Meteo, diferente do snapshot atual). Fail-safe:
 * erro → lista vazia, nunca dado inventado.
 */
export async function fetchWeatherForecast(lat: number, lng: number, days = 15): Promise<WeatherForecast> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,wind_gusts_10m_max',
    forecast_days: String(Math.min(16, Math.max(1, days))),
    timezone: 'UTC',
  })
  try {
    const data = await fetchJson(`${WEATHER_URL}?${params.toString()}`)
    const daily = (data.daily ?? {}) as DailyForecast
    const dates = daily.time ?? []
    const out: ForecastDay[] = dates.map((date, index) => {
      const precipitation = daily.precipitation_sum?.[index] ?? null
      const windGust = daily.wind_gusts_10m_max?.[index] ?? null
      return {
        date,
        tempMaxC: daily.temperature_2m_max?.[index] ?? undefined,
        tempMinC: daily.temperature_2m_min?.[index] ?? undefined,
        precipitationSumMm: precipitation ?? undefined,
        windGustMaxKmh: windGust ?? undefined,
        weatherRiskLevel: classifyForecastDay(precipitation, windGust),
      }
    })
    return { provider: 'open-meteo', fetchedAt: new Date().toISOString(), days: out }
  } catch (err) {
    console.error('[weather] fetch previsão falhou', err)
    return { provider: 'open-meteo', fetchedAt: new Date().toISOString(), days: [] }
  }
}

interface DailyFlood {
  river_discharge?: (number | null)[]
}

/** Classifica o risco de inundação pela vazão (heurística piloto; sem retorno-period GloFAS). */
function classifyFlood(discharge: number | null | undefined): { floodRisk: HydricSnapshot['floodRisk']; weatherRiskLevel: WeatherRiskLevel } {
  if (discharge == null) return { floodRisk: 'UNAVAILABLE', weatherRiskLevel: 'ATTENTION' }
  if (discharge >= 3000) return { floodRisk: 'HIGH', weatherRiskLevel: 'CRITICAL' }
  if (discharge >= 1500) return { floodRisk: 'MEDIUM', weatherRiskLevel: 'ATTENTION' }
  return { floodRisk: 'LOW', weatherRiskLevel: 'NORMAL' }
}

/** Busca a vazão fluvial (GloFAS via Open-Meteo Flood). Fail-safe → ATENCAO/UNAVAILABLE. */
export async function fetchHydricSnapshot(lat: number, lng: number): Promise<HydricSnapshot> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    daily: 'river_discharge',
    forecast_days: '1',
    timezone: 'UTC',
  })
  try {
    const data = await fetchJson(`${FLOOD_URL}?${params.toString()}`)
    const daily = (data.daily ?? {}) as DailyFlood
    const discharge = Array.isArray(daily.river_discharge) ? daily.river_discharge[0] : null
    const { floodRisk, weatherRiskLevel } = classifyFlood(discharge)
    return {
      provider: 'open-meteo-flood',
      fetchedAt: new Date().toISOString(),
      riverDischarge: discharge ?? undefined,
      floodRisk,
      weatherRiskLevel,
    }
  } catch (err) {
    console.error('[weather] fetch hídrico falhou', err)
    return { provider: 'open-meteo-flood', fetchedAt: new Date().toISOString(), floodRisk: 'UNAVAILABLE', weatherRiskLevel: 'ATTENTION' }
  }
}
