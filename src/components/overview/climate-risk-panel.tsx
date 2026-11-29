/**
 * climate-risk-panel.tsx — risco climático de todas as fazendas, com filtro.
 *
 * Substitui o par WeatherPanel + FarmsWeatherStrip: em vez de mostrar só a
 * fazenda atual, deixa filtrar por estado/fazenda e compara quem está mais
 * exposto a calor, chuva/vento e enchente — os fatores que geram risco de
 * operação. Todo número vem de `useFarmsWeather` (Open-Meteo real).
 */
import { useMemo, useState } from 'react'
import type { Equipment, Farm } from '../../lib/api'
import { useFarm } from '../shell/FarmContext'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import { Select } from '../ui/Select'
import type { FarmWeatherRow } from './use-farms-weather'
import { useFarmForecast, type ForecastDayState } from './use-farm-forecast'

const WEATHER_ICON: Record<string, { name: string; className: string }> = {
  NORMAL: { name: 'wb_sunny', className: 'text-warning-dark' },
  ATTENTION: { name: 'rainy', className: 'text-brand-site' },
  CRITICAL: { name: 'rainy', className: 'text-brand-dark' },
}

/** Linhas de máxima/mínima, em viewBox percentual (0–100) pra alinhar com as
 * colunas do grid de ícones abaixo, sem depender de medir o container em pixels. */
function ForecastTrendLine({ days }: { days: ForecastDayState[] }) {
  const temps = days.flatMap((day) => [day.tempMaxC, day.tempMinC]).filter((value): value is number => value != null)
  const tempMax = temps.length > 0 ? Math.max(...temps) : 35
  const tempMin = temps.length > 0 ? Math.min(...temps) : 15
  const tempRange = Math.max(1, tempMax - tempMin)
  const H = 100
  const pad = 14

  const x = (index: number) => (days.length === 1 ? 50 : (index / (days.length - 1)) * 100)
  const y = (temp: number) => H - pad - ((temp - tempMin) / tempRange) * (H - pad * 2)
  const buildPath = (pick: (day: ForecastDayState) => number | undefined) =>
    days
      .map((day, index) => ({ x: x(index), value: pick(day) }))
      .filter((c): c is { x: number; value: number } => c.value != null)
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${y(c.value).toFixed(1)}`)
      .join(' ')

  return (
    <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="block h-16 w-full" aria-hidden="true">
      <path d={buildPath((day) => day.tempMinC)} fill="none" stroke="var(--color-brand-site)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" vectorEffect="non-scaling-stroke" />
      <path d={buildPath((day) => day.tempMaxC)} fill="none" stroke="var(--color-danger)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const WEEKDAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

function ForecastTrend({ farmId }: { farmId: string }) {
  const { days: allDays, loading, error } = useFarmForecast(farmId)
  const [range, setRange] = useState<7 | 15>(15)
  const days = allDays.slice(0, range)
  const criticalDays = days.filter((day) => day.riskLevel === 'CRITICAL')

  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
          <Icon name="calendar_month" className="text-[14px]" /> Tendência dos próximos dias
          <InfoTooltip text="Fonte Open-Meteo · previsão pública, ajuda a se programar com antecedência." />
        </p>
        <div className="flex rounded-full border border-line p-0.5">
          {([7, 15] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setRange(option)}
              className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold transition-colors ${range === option ? 'bg-brand-site text-white' : 'text-ink-soft hover:text-ink'}`}
            >
              {option} dias
            </button>
          ))}
        </div>
      </div>
      {days.length > 0 && (
        <div className="mt-2 flex items-center justify-center gap-3 text-[9.5px] font-bold text-ink-soft">
          <span className="inline-flex items-center gap-1"><span className="h-[2px] w-3 rounded-full bg-danger" /> Máx.</span>
          <span className="inline-flex items-center gap-1"><span className="h-[2px] w-3 rounded-full bg-brand-site opacity-55" /> Mín.</span>
        </div>
      )}
      {criticalDays.length > 0 && (
        <p className="m-0 mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-danger-dark">
          <span className="size-1.5 shrink-0 rounded-full bg-danger" />
          Chuva forte prevista para {criticalDays
            .map((day) => {
              const date = new Date(`${day.date}T00:00:00Z`)
              return `${date.getUTCDate()}/${date.getUTCMonth() + 1}`
            })
            .join(', ')}
        </p>
      )}
      {loading ? (
        <div className="mt-3 h-[140px] animate-pulse rounded-[10px] bg-surface-subtle" />
      ) : error || days.length === 0 ? (
        <p className="m-0 mt-2 text-[12px] text-ink-soft">Previsão indisponível no momento.</p>
      ) : (
        <div className="mt-4">
          <ForecastTrendLine days={days} />
          <div className="mt-2 grid gap-x-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((day) => {
              const date = new Date(`${day.date}T00:00:00Z`)
              const weather = WEATHER_ICON[day.riskLevel] ?? WEATHER_ICON.NORMAL
              const hasRain = day.precipitationSumMm != null && day.precipitationSumMm > 0
              return (
                <div key={day.date} className="flex flex-col items-center gap-[3px]">
                  <Icon name={weather.name} className={`text-[16px] ${weather.className}`} />
                  <span className="text-[10px] font-extrabold leading-none text-ink">{day.tempMaxC != null ? `${day.tempMaxC.toFixed(0)}°` : '—'}</span>
                  <span className="text-[9px] font-semibold leading-none text-ink-soft opacity-70">{day.tempMinC != null ? `${day.tempMinC.toFixed(0)}°` : '—'}</span>
                  {hasRain && <span className="mt-[1px] text-[8px] font-bold leading-none text-brand-site">{day.precipitationSumMm!.toFixed(0)}mm</span>}
                  <span className="mt-1 flex flex-col items-center leading-tight">
                    <span className="text-[8.5px] font-bold text-ink-soft">{WEEKDAY_SHORT[date.getUTCDay()]}</span>
                    <span className="font-mono text-[8.5px] font-bold tabular-nums text-ink-soft">{String(date.getUTCDate()).padStart(2, '0')}/{String(date.getUTCMonth() + 1).padStart(2, '0')}</span>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

const FLOOD_TONE: Record<string, string> = {
  LOW: 'text-success-dark bg-success-soft',
  MEDIUM: 'text-warning-dark bg-warning-soft',
  HIGH: 'text-danger-dark bg-danger-soft',
}

interface MetricRow {
  farmId: string
  farmName: string
  value: number
}

function MetricRanking({ icon, label, unit, rows, barClassName }: { icon: string; label: string; unit: string; rows: MetricRow[]; barClassName: string }) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div>
      <p className="m-0 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
        <Icon name={icon} className="text-[14px]" /> {label}
      </p>
      <div className="mt-2.5 flex flex-col gap-2">
        {rows.length === 0 ? (
          <p className="m-0 text-[12px] text-ink-soft">Sem leitura no filtro atual.</p>
        ) : (
          rows.map((row) => (
            <div key={row.farmId} className="flex items-center gap-2.5">
              <span className="w-[104px] shrink-0 truncate text-[12px] font-bold text-ink">{row.farmName}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                <span className={`block h-full rounded-full ${barClassName}`} style={{ width: `${Math.max(6, (row.value / max) * 100)}%` }} />
              </div>
              <span className="w-14 shrink-0 text-right font-mono text-[11.5px] font-bold text-ink-soft">{row.value.toFixed(0)}{unit}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

/**
 * Cruza equipamentos com o risco climático/hídrico ATUAL da fazenda — separado
 * por modo, porque o risco não é o mesmo: campo aberto (chuva/vento → atoleiro)
 * é diferente de trânsito (enchente → rota comprometida). Não existe hoje uma
 * data de agendamento futuro de operação no sistema — por isso os alertas são
 * sobre agora, não sobre "daqui a 3 dias"; seria fabricar um dado que o app não tem.
 */
function FieldExposureAlert({ farmId, equipment, riskLevel, floodRisk }: { farmId: string; equipment: Equipment[]; riskLevel: string | null; floodRisk: string | null }) {
  const fieldEquipment = equipment.filter((item) => item.currentFarmId === farmId && item.operationModeDefault === 'CAMPO')
  const transitEquipment = equipment.filter((item) => item.currentFarmId === farmId && item.operationModeDefault === 'TRANSPORTE')

  const fieldCritical = riskLevel === 'CRITICAL'
  const showField = (riskLevel === 'ATTENTION' || riskLevel === 'CRITICAL') && fieldEquipment.length > 0
  const transitCritical = floodRisk === 'HIGH'
  const showTransit = (floodRisk === 'HIGH' || floodRisk === 'MEDIUM') && transitEquipment.length > 0

  if (!showField && !showTransit) return null

  return (
    <div className="mt-4 flex flex-col gap-2">
      {showField && (
        <div className={`flex items-start gap-3 rounded-[10px] border px-4 py-3 ${fieldCritical ? 'border-danger/30 bg-danger-soft' : 'border-warning/30 bg-warning-soft'}`}>
          <Icon name="agriculture" className={`mt-0.5 text-[15px] ${fieldCritical ? 'text-danger-dark' : 'text-warning-dark'}`} />
          <p className={`m-0 text-[11.5px] font-bold leading-snug ${fieldCritical ? 'text-danger-dark' : 'text-warning-dark'}`}>
            {fieldEquipment.length === 1 ? '1 equipamento configurado' : `${fieldEquipment.length} equipamentos configurados`} pra operar em campo aberto nessa fazenda, com clima {fieldCritical ? 'crítico' : 'em atenção'} agora.
            {' '}Avalie adiar operações de campo até melhorar.
          </p>
        </div>
      )}
      {showTransit && (
        <div className={`flex items-start gap-3 rounded-[10px] border px-4 py-3 ${transitCritical ? 'border-danger/30 bg-danger-soft' : 'border-warning/30 bg-warning-soft'}`}>
          <Icon name="local_shipping" className={`mt-0.5 text-[15px] ${transitCritical ? 'text-danger-dark' : 'text-warning-dark'}`} />
          <p className={`m-0 text-[11.5px] font-bold leading-snug ${transitCritical ? 'text-danger-dark' : 'text-warning-dark'}`}>
            {transitEquipment.length === 1 ? '1 caminhão configurado' : `${transitEquipment.length} caminhões configurados`} pra transporte nessa fazenda, com risco de enchente {transitCritical ? 'alto' : 'moderado'} agora.
            {' '}Avalie rotas alternativas antes de sair.
          </p>
        </div>
      )}
    </div>
  )
}

function SingleStat({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="rounded-[10px] bg-surface-subtle p-3 text-center">
      <Icon name={icon} className="text-[17px] text-brand-site" />
      <div className="mt-1 text-[15px] font-extrabold leading-none text-ink">{value}</div>
      <div className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">{label}</div>
    </div>
  )
}

export function ClimateRiskPanel({
  farms,
  weatherRows,
  loading,
  equipment,
}: {
  farms: Farm[]
  weatherRows: FarmWeatherRow[]
  loading: boolean
  equipment: Equipment[]
}) {
  // Filtro de fazenda compartilhado com a Investigação de Risco (FarmContext) —
  // muda em um lugar, reflete nas duas páginas. `uf` só estreita a lista de
  // opções do seletor de fazenda aqui, não é compartilhado.
  const { viewFarmId: farmId, setViewFarmId: setFarmId, clearViewFarmFilter } = useFarm()
  const [uf, setUf] = useState('ALL')

  const ufs = useMemo(() => [...new Set(farms.map((farm) => farm.uf).filter(Boolean))].sort(), [farms])
  const farmsInUf = useMemo(() => (uf === 'ALL' ? farms : farms.filter((farm) => farm.uf === uf)), [farms, uf])
  const visibleFarmIds = useMemo(
    () => new Set((farmId === 'ALL' ? farmsInUf : farmsInUf.filter((farm) => farm.id === farmId)).map((farm) => farm.id)),
    [farmsInUf, farmId],
  )
  const visibleRows = weatherRows.filter((row) => visibleFarmIds.has(row.farmId))
  const singleFarm = visibleRows.length === 1 ? visibleRows[0] : null

  const heatRows: MetricRow[] = visibleRows.filter((row) => row.state?.tempC != null).map((row) => ({ farmId: row.farmId, farmName: row.farmName, value: row.state!.tempC! }))
  const rainRows: MetricRow[] = visibleRows.filter((row) => row.state?.precipitationMm != null).map((row) => ({ farmId: row.farmId, farmName: row.farmName, value: row.state!.precipitationMm! }))
  const windRows: MetricRow[] = visibleRows.filter((row) => row.state?.windGustKmh != null).map((row) => ({ farmId: row.farmId, farmName: row.farmName, value: row.state!.windGustKmh! }))
  const floodRows = visibleRows.filter((row) => row.state?.floodRisk)

  const withRisk = visibleRows.filter((row) => row.state?.riskLevel)
  const criticalCount = withRisk.filter((row) => row.state?.riskLevel === 'CRITICAL').length
  const attentionCount = withRisk.filter((row) => row.state?.riskLevel === 'ATTENTION').length
  const normalCount = withRisk.filter((row) => row.state?.riskLevel === 'NORMAL').length
  const overallTone = criticalCount > 0 ? 'danger' : attentionCount > 0 ? 'warning' : 'success'
  const overallLabel = withRisk.length === 0
    ? 'Sem leitura suficiente'
    : criticalCount > 0
      ? `${criticalCount} ${criticalCount === 1 ? 'fazenda' : 'fazendas'} em risco alto`
      : attentionCount > 0
        ? `${attentionCount} ${attentionCount === 1 ? 'fazenda' : 'fazendas'} em atenção`
        : 'Sem risco climático'

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Risco climático</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">Acompanhamento de riscos climáticos</h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select tone="subtle" aria-label="Filtrar por estado" value={uf} onChange={(event) => { setUf(event.target.value); setFarmId('ALL') }} className="!w-auto !min-w-[96px]">
            <option value="ALL">Todos os estados</option>
            {ufs.map((value) => <option key={value} value={value}>{value}</option>)}
          </Select>
          <Select tone="subtle" aria-label="Filtrar por fazenda" value={farmId} onChange={(event) => setFarmId(event.target.value)} className="!w-auto !min-w-[130px]">
            <option value="ALL">Todas as fazendas</option>
            {farmsInUf.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
          </Select>
          {(farmId !== 'ALL' || uf !== 'ALL') && (
            <button
              type="button"
              onClick={() => { setUf('ALL'); clearViewFarmFilter() }}
              className="px-1.5 text-[11px] font-bold text-ink-soft/80 underline-offset-2 hover:text-ink hover:underline"
            >
              Limpar filtro
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-20 animate-pulse rounded-[10px] bg-surface-subtle" />)}
        </div>
      ) : (
        <>
          <div className="mt-5 flex items-center gap-2">
            <span className={`size-1.5 shrink-0 rounded-full ${overallTone === 'danger' ? 'bg-danger' : overallTone === 'warning' ? 'bg-warning' : 'bg-success'}`} />
            <span className={`text-[12px] font-bold ${overallTone === 'danger' ? 'text-danger-dark' : overallTone === 'warning' ? 'text-warning-dark' : 'text-ink-muted'}`}>{overallLabel}</span>
            {withRisk.length > 1 && (
              <div className="ml-auto flex h-1 w-[90px] overflow-hidden rounded-full bg-surface-subtle">
                {normalCount > 0 && <span className="h-full bg-success" style={{ width: `${(normalCount / withRisk.length) * 100}%` }} />}
                {attentionCount > 0 && <span className="h-full bg-warning" style={{ width: `${(attentionCount / withRisk.length) * 100}%` }} />}
                {criticalCount > 0 && <span className="h-full bg-danger" style={{ width: `${(criticalCount / withRisk.length) * 100}%` }} />}
              </div>
            )}
          </div>
          {singleFarm ? (
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SingleStat icon="thermostat" label="Calor" value={singleFarm.state?.tempC != null ? `${singleFarm.state.tempC.toFixed(0)}°C` : '—'} />
              <SingleStat icon="water_drop" label="Chuva" value={singleFarm.state?.precipitationMm != null ? `${singleFarm.state.precipitationMm.toFixed(0)}mm` : '—'} />
              <SingleStat icon="air" label="Vento" value={singleFarm.state?.windGustKmh != null ? `${singleFarm.state.windGustKmh.toFixed(0)}km/h` : '—'} />
              <SingleStat icon="flood" label="Enchente" value={singleFarm.state?.floodRisk ?? '—'} />
            </div>
          ) : null}
          {singleFarm && <ForecastTrend farmId={singleFarm.farmId} />}
          {singleFarm && (
            <FieldExposureAlert
              farmId={singleFarm.farmId}
              equipment={equipment}
              riskLevel={singleFarm.state?.riskLevel ?? null}
              floodRisk={singleFarm.state?.floodRisk ?? null}
            />
          )}
          {!singleFarm && (
            <div className="mt-6 grid gap-6 sm:grid-cols-2">
              <MetricRanking icon="thermostat" label="Calor" unit="°C" rows={heatRows} barClassName="bg-danger" />
              <MetricRanking icon="water_drop" label="Chuva" unit="mm" rows={rainRows} barClassName="bg-brand-site" />
              <MetricRanking icon="air" label="Vento" unit="km/h" rows={windRows} barClassName="bg-warning" />
              <div>
                <p className="m-0 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
                  <Icon name="flood" className="text-[14px]" /> Risco de enchente
                </p>
                <div className="mt-2.5 flex flex-col gap-2">
                  {floodRows.length === 0 ? (
                    <p className="m-0 text-[12px] text-ink-soft">Sem leitura hídrica no filtro atual.</p>
                  ) : (
                    floodRows.map((row) => (
                      <div key={row.farmId} className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12px] font-bold text-ink">{row.farmName}</span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold ${FLOOD_TONE[row.state!.floodRisk!] ?? 'bg-surface-subtle text-ink-soft'}`}>{row.state!.floodRisk}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
          <p className="m-0 mt-5 border-t border-line pt-4 text-[11.5px] leading-relaxed text-ink-muted">
            Fonte Open-Meteo, leitura mais recente de cada fazenda{singleFarm ? ' e previsão pública de 15 dias' : ''}.
          </p>
        </>
      )}
    </Card>
  )
}
