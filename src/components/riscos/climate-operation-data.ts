/**
 * climate-operation-data.ts — leitura de apresentação de "Clima & Operação".
 *
 * Cruza fatos que já vêm do backend — previsão pública (Open-Meteo), snapshot
 * de clima/hídrico, frota, modo de operação e operações em curso — e monta a
 * cadeia que o produtor lê de uma vez:
 *
 *   chuva prevista → máquinas expostas → região de maior risco
 *   → risco operacional → recomendação de reprogramação.
 *
 * Nada aqui inventa dado: os limiares abaixo são de LEITURA (quando destacar
 * na tela), nunca substituem o `weatherRiskLevel` que o servidor já decidiu —
 * ele entra na conta com o mesmo peso. Não existe hoje agenda futura de
 * operação no sistema: "máquinas expostas" é o que está configurado para cada
 * modo (`operationModeDefault`) mais o que está ACTIVE/PAUSED agora, e a UI diz
 * isso com essas palavras.
 */
import type { Equipment, Farm, Operation } from '../../lib/api'
import type { ForecastDayState } from '../overview/use-farm-forecast'
import type { FarmWeatherRow } from '../overview/use-farms-weather'

/** Janela padrão de planejamento: uma semana à frente. */
export const HORIZON_DAYS = 7

/** Limiares de leitura (mm/dia e km/h de rajada) para destacar um dia. */
const RAIN_ATTENTION_MM = 20
const RAIN_CRITICAL_MM = 50
export const WIND_ATTENTION_KMH = 60
export const WIND_CRITICAL_KMH = 80
/** Dia "operável": pouca chuva acumulada e sem risco climático marcado. */
const DRY_DAY_MM = 5

export type ClimateSeverity = 'CRITICAL' | 'WARNING'

export interface ClimateExposure {
  /** Equipamentos da fazenda configurados para campo aberto. */
  field: number
  /** Equipamentos da fazenda configurados para transporte (caminhões). */
  transit: number
  /** Operações ACTIVE/PAUSED nessa fazenda agora. */
  running: number
  /** Tipos de equipamento presentes, para dar nome ao que está exposto. */
  sample: string[]
}

export interface ClimateChain {
  farmId: string
  farmName: string
  location: string
  cropType: string | null
  severity: ClimateSeverity
  /** Dias da janela marcados como risco (previsão ou limiar de leitura). */
  riskDays: ForecastDayState[]
  /** Todos os dias da janela, para a faixa de previsão do card. */
  days: ForecastDayState[]
  windowLabel: string
  rainMm: number
  windMaxKmh: number | null
  tempMaxC: number | null
  floodRisk: string | null
  exposure: ClimateExposure
  /** Posição da fazenda no ranking de chuva prevista da janela (1 = mais chuva). */
  rainRank: number
  rainRankTotal: number
  /** Índice de risco operacional dessa fazenda na janela (0–100, maior é pior). */
  riskScore: number
  riskLabel: string
  /** Primeiro dia operável depois do bloco de risco, quando a previsão alcança. */
  nextSafeDate: string | null
  recommendation: string
}

export interface ClimateOperationModel {
  chains: ClimateChain[]
  /** Fazendas com previsão lida, sem dia de risco na janela. */
  clearFarms: { farmId: string; farmName: string; location: string }[]
  /** Índice climático agora (0–100) a partir do snapshot de cada fazenda. */
  indexNow: number | null
  /** Índice climático médio dos próximos 3 dias, para o índice de tendência. */
  indexAhead: number | null
  rainAheadMm: number
  rainAheadFarm: string | null
  /** Chuva dos 3 primeiros dias vs. o restante da janela — direção da tendência. */
  rainNearMm: number
  rainLateMm: number
  /** Maior rajada de vento prevista na janela, entre as fazendas do filtro. */
  windAheadKmh: number | null
  windAheadFarm: string | null
  exposedField: number
  exposedTransit: number
  exposedRunning: number
  farmsAtRisk: number
  farmsRead: number
}

const LEVEL_SCORE: Record<string, number> = { NORMAL: 20, ATTENTION: 55, CRITICAL: 85 }

function levelScore(level: string | null | undefined): number | null {
  if (!level) return null
  return LEVEL_SCORE[level] ?? null
}

/** DD/MM sem depender de fuso — a previsão vem em datas de calendário. */
export function shortDate(date: string): string {
  const [, month, day] = date.split('-')
  return `${day}/${month}`
}

export function isRiskDay(day: ForecastDayState): boolean {
  if (day.riskLevel === 'ATTENTION' || day.riskLevel === 'CRITICAL') return true
  if ((day.precipitationSumMm ?? 0) >= RAIN_ATTENTION_MM) return true
  if ((day.windGustMaxKmh ?? 0) >= WIND_ATTENTION_KMH) return true
  return false
}

function isCriticalDay(day: ForecastDayState): boolean {
  if (day.riskLevel === 'CRITICAL') return true
  if ((day.precipitationSumMm ?? 0) >= RAIN_CRITICAL_MM) return true
  if ((day.windGustMaxKmh ?? 0) >= WIND_CRITICAL_KMH) return true
  return false
}

export function riskLabelOf(score: number): string {
  if (score >= 80) return 'Crítico'
  if (score >= 60) return 'Alto'
  if (score >= 40) return 'Moderado'
  return 'Baixo'
}

function sum(values: (number | undefined)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0)
}

function buildExposure(farmId: string, equipment: Equipment[], operations: Operation[]): ClimateExposure {
  const onFarm = equipment.filter((item) => item.currentFarmId === farmId)
  return {
    // `operationModeDefault` ausente conta como campo: é o padrão do maquinário
    // agrícola e o backend só marca TRANSPORTE explicitamente.
    field: onFarm.filter((item) => item.operationModeDefault !== 'TRANSPORTE').length,
    transit: onFarm.filter((item) => item.operationModeDefault === 'TRANSPORTE').length,
    running: operations.filter(
      (operation) => operation.farmId === farmId && (operation.status === 'ACTIVE' || operation.status === 'PAUSED'),
    ).length,
    sample: [...new Set(onFarm.map((item) => item.type ?? `${item.make} ${item.model}`))].slice(0, 3),
  }
}

/**
 * Só as ações (o "o que fazer"). O "quando" já aparece no título acima, que usa
 * `nextSafeDate` diretamente — repetir a data aqui deixaria o card cheio de
 * texto dizendo a mesma coisa duas vezes.
 */
function buildRecommendation(chain: Omit<ClimateChain, 'recommendation'>): string {
  const { exposure, severity, riskDays, floodRisk } = chain
  const when = riskDays.length > 0 ? shortDate(riskDays[0].date) : 'nos próximos dias'
  const parts: string[] = []

  if (exposure.running > 0) {
    parts.push(
      exposure.running === 1
        ? `A operação em curso nessa fazenda precisa de revisão antes de ${when}`
        : `As ${exposure.running} operações em curso nessa fazenda precisam de revisão antes de ${when}`,
    )
  }
  if (exposure.field > 0) {
    parts.push(
      severity === 'CRITICAL'
        ? `Reprogramar ${exposure.field === 1 ? '1 máquina' : `${exposure.field} máquinas`} de campo`
        : `Antecipar o que der de campo para antes de ${when}`,
    )
  }
  if (exposure.transit > 0 && (floodRisk === 'HIGH' || floodRisk === 'MEDIUM')) {
    parts.push(
      `Verificar rota alternativa para ${exposure.transit === 1 ? '1 caminhão' : `${exposure.transit} caminhões`} (risco de enchente ${floodRisk === 'HIGH' ? 'alto' : 'moderado'})`,
    )
  }
  if (parts.length === 0) parts.push('Nenhuma máquina cadastrada nessa fazenda. Acompanhe a previsão')

  return `${parts.join('. ')}.`
}

export function buildClimateOperation({
  farms,
  weatherRows,
  forecastByFarm,
  equipment,
  operations,
  horizonDays = HORIZON_DAYS,
}: {
  farms: Farm[]
  weatherRows: FarmWeatherRow[]
  forecastByFarm: Record<string, ForecastDayState[]>
  equipment: Equipment[]
  operations: Operation[]
  horizonDays?: number
}): ClimateOperationModel {
  const weatherByFarm = new Map(weatherRows.map((row) => [row.farmId, row]))

  const perFarm = farms.map((farm) => {
    const all = forecastByFarm[farm.id] ?? []
    const days = all.slice(0, horizonDays)
    const windValues = days.map((day) => day.windGustMaxKmh).filter((value): value is number => value != null)
    return {
      farm,
      days,
      all,
      rainMm: sum(days.map((day) => day.precipitationSumMm)),
      windMaxKmh: windValues.length > 0 ? Math.max(...windValues) : null,
    }
  })

  const read = perFarm.filter((row) => row.days.length > 0)
  const rainOrder = [...read].sort((a, b) => b.rainMm - a.rainMm).map((row) => row.farm.id)

  const chains: ClimateChain[] = []
  const clearFarms: ClimateOperationModel['clearFarms'] = []

  for (const { farm, days, all, rainMm } of read) {
    const location = [farm.city, farm.uf].filter(Boolean).join(' · ')
    const riskDays = days.filter(isRiskDay)
    if (riskDays.length === 0) {
      clearFarms.push({ farmId: farm.id, farmName: farm.name, location })
      continue
    }

    const weather = weatherByFarm.get(farm.id)?.state ?? null
    const floodRisk = weather?.floodRisk ?? null
    const exposure = buildExposure(farm.id, equipment, operations)
    const severity: ClimateSeverity = riskDays.some(isCriticalDay) || floodRisk === 'HIGH' ? 'CRITICAL' : 'WARNING'

    // Índice = severidade da janela + exposição real + risco hídrico + o nível
    // que o servidor já publicou para agora. Cada parcela é limitada, então o
    // resultado não estoura por acúmulo de fatores pequenos.
    const base = severity === 'CRITICAL' ? 70 : 45
    const exposureBonus = Math.min(18, (exposure.field + exposure.transit) * 3 + exposure.running * 4)
    const floodBonus = floodRisk === 'HIGH' ? 8 : floodRisk === 'MEDIUM' ? 4 : 0
    const nowBonus = weather?.riskLevel === 'CRITICAL' ? 6 : weather?.riskLevel === 'ATTENTION' ? 3 : 0
    const riskScore = Math.min(100, base + exposureBonus + floodBonus + nowBonus)

    const lastRiskDate = riskDays[riskDays.length - 1].date
    const nextSafe = all.find(
      (day) => day.date > lastRiskDate && (day.precipitationSumMm ?? 0) < DRY_DAY_MM && day.riskLevel === 'NORMAL',
    )

    const rankIndex = rainOrder.indexOf(farm.id)
    const windValues = days.map((day) => day.windGustMaxKmh).filter((value): value is number => value != null)
    const tempValues = days.map((day) => day.tempMaxC).filter((value): value is number => value != null)

    const partial: Omit<ClimateChain, 'recommendation'> = {
      farmId: farm.id,
      farmName: farm.name,
      location,
      cropType: farm.cropType ?? null,
      severity,
      riskDays,
      days,
      windowLabel:
        riskDays.length === 1 ? shortDate(riskDays[0].date) : `${shortDate(riskDays[0].date)} a ${shortDate(lastRiskDate)}`,
      rainMm,
      windMaxKmh: windValues.length > 0 ? Math.max(...windValues) : null,
      tempMaxC: tempValues.length > 0 ? Math.max(...tempValues) : null,
      floodRisk,
      exposure,
      rainRank: rankIndex >= 0 ? rankIndex + 1 : read.length,
      rainRankTotal: read.length,
      riskScore,
      riskLabel: riskLabelOf(riskScore),
      nextSafeDate: nextSafe?.date ?? null,
    }
    chains.push({ ...partial, recommendation: buildRecommendation(partial) })
  }

  chains.sort((a, b) => b.riskScore - a.riskScore || b.rainMm - a.rainMm)

  const nowScores = weatherRows
    .map((row) => levelScore(row.state?.riskLevel))
    .filter((value): value is number => value != null)
  const aheadScores = read.flatMap((row) =>
    row.days.slice(0, 3).map((day) => levelScore(day.riskLevel)).filter((value): value is number => value != null),
  )

  const rainLeader = [...read].sort((a, b) => b.rainMm - a.rainMm)[0] ?? null
  const windLeader = [...read]
    .filter((row) => row.windMaxKmh != null)
    .sort((a, b) => (b.windMaxKmh ?? 0) - (a.windMaxKmh ?? 0))[0] ?? null

  return {
    chains,
    clearFarms,
    indexNow: nowScores.length > 0 ? Math.round(nowScores.reduce((a, b) => a + b, 0) / nowScores.length) : null,
    indexAhead: aheadScores.length > 0 ? Math.round(aheadScores.reduce((a, b) => a + b, 0) / aheadScores.length) : null,
    rainAheadMm: rainLeader?.rainMm ?? 0,
    rainAheadFarm: rainLeader?.farm.name ?? null,
    rainNearMm: read.reduce((total, row) => total + sum(row.days.slice(0, 3).map((day) => day.precipitationSumMm)), 0),
    rainLateMm: read.reduce((total, row) => total + sum(row.days.slice(3).map((day) => day.precipitationSumMm)), 0),
    windAheadKmh: windLeader?.windMaxKmh ?? null,
    windAheadFarm: windLeader?.farm.name ?? null,
    exposedField: chains.reduce((total, chain) => total + chain.exposure.field, 0),
    exposedTransit: chains.reduce((total, chain) => total + chain.exposure.transit, 0),
    exposedRunning: chains.reduce((total, chain) => total + chain.exposure.running, 0),
    farmsAtRisk: chains.length,
    farmsRead: read.length,
  }
}
