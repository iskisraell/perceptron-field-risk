/**
 * climate-operation.tsx — bloco "02 · Clima & Operação" da Investigação de Risco.
 *
 * Responde "o clima está afetando ou pode afetar minha operação?" cruzando, na
 * mesma tela: chuva, temperatura, vento e previsão (Open-Meteo) × localização,
 * máquinas, caminhões e tipo de operação × cultura e safra (ZARC/MAPA) × as
 * áreas de maior risco. A leitura central é a cadeia:
 *
 *   chuva prevista → máquinas programadas → região de maior risco
 *   → aumento do risco operacional → recomendação de reprogramação.
 */
import { useMemo } from 'react'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { HeaderStat } from '../ui/HeaderStat'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { HeaderKpi } from '../ui/StickyKpiHeader'
import { PlantingRiskCalendarCard } from '../overview/planting-window-calendar'
import { usePlantingWindow } from '../overview/use-planting-window'
import type { FarmWeatherRow } from '../overview/use-farms-weather'
import type { ForecastDayState } from '../overview/use-farm-forecast'
import { HORIZON_DAYS, WIND_ATTENTION_KMH, WIND_CRITICAL_KMH, shortDate, type ClimateChain, type ClimateOperationModel } from './climate-operation-data'

const WEEKDAY_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

const DAY_ICON: Record<string, { name: string; className: string }> = {
  NORMAL: { name: 'wb_sunny', className: 'text-warning-dark' },
  ATTENTION: { name: 'rainy', className: 'text-brand-site' },
  CRITICAL: { name: 'thunderstorm', className: 'text-danger-dark' },
}

const FLOOD_LABEL: Record<string, string> = { LOW: 'baixo', MEDIUM: 'moderado', HIGH: 'alto' }

/**
 * KPIs de atenção do cabeçalho fixo. O índice de tendência compara o índice
 * climático de agora (snapshot do servidor) com a média dos próximos 3 dias da
 * previsão — subir é ruim, por isso `good: false` quando aponta pra cima.
 */
export function buildClimateKpis(model: ClimateOperationModel): HeaderKpi[] {
  const indexDelta = model.indexNow != null && model.indexAhead != null ? model.indexAhead - model.indexNow : null
  const rainDelta = model.rainNearMm - model.rainLateMm

  return [
    {
      id: 'indice',
      label: 'Índice climático',
      value: model.indexAhead != null ? String(model.indexAhead) : '—',
      info: model.indexNow != null ? `agora ${model.indexNow} · próximos 3 dias` : 'sem leitura suficiente',
      icon: 'rainy',
      tone: (model.indexAhead ?? 0) >= 70 ? 'danger' : (model.indexAhead ?? 0) >= 45 ? 'warning' : 'success',
      trend:
        indexDelta == null
          ? undefined
          : {
              direction: indexDelta > 4 ? 'up' : indexDelta < -4 ? 'down' : 'flat',
              label: `${indexDelta > 0 ? '+' : ''}${indexDelta}`,
              good: Math.abs(indexDelta) <= 4 ? null : indexDelta < 0,
            },
    },
    {
      id: 'chuva',
      label: 'Chuva prevista 7d',
      value: `${model.rainAheadMm.toFixed(0)} mm`,
      info: model.rainAheadFarm ? `maior acúmulo: ${model.rainAheadFarm}` : 'sem previsão lida',
      icon: 'water_drop',
      tone: model.rainAheadMm >= 80 ? 'danger' : model.rainAheadMm >= 30 ? 'warning' : 'brand',
      trend: {
        direction: rainDelta > 5 ? 'up' : rainDelta < -5 ? 'down' : 'flat',
        label: rainDelta > 5 ? 'concentra' : rainDelta < -5 ? 'piora' : 'estável',
        good: Math.abs(rainDelta) <= 5 ? null : false,
      },
    },
    {
      id: 'vento',
      label: 'Vento máx. 7d',
      value: model.windAheadKmh != null ? `${model.windAheadKmh.toFixed(0)} km/h` : '—',
      info: model.windAheadFarm ? `maior rajada prevista: ${model.windAheadFarm}` : 'sem previsão lida',
      icon: 'air',
      tone: (model.windAheadKmh ?? 0) >= WIND_CRITICAL_KMH ? 'danger' : (model.windAheadKmh ?? 0) >= WIND_ATTENTION_KMH ? 'warning' : 'brand',
    },
    {
      id: 'maquinas',
      label: 'Máquinas expostas',
      value: String(model.exposedField),
      info: 'configuradas para campo em fazenda com alerta',
      icon: 'agriculture',
      tone: model.exposedField > 0 ? 'warning' : 'success',
    },
    {
      id: 'caminhoes',
      label: 'Caminhões expostos',
      value: String(model.exposedTransit),
      info: 'configurados para transporte em fazenda com alerta',
      icon: 'local_shipping',
      tone: model.exposedTransit > 0 ? 'warning' : 'success',
    },
    {
      id: 'operacoes',
      label: 'Operações a rever',
      value: String(model.exposedRunning),
      info: 'ativas ou pausadas em fazenda com alerta',
      icon: 'event_repeat',
      tone: model.exposedRunning > 0 ? 'danger' : 'success',
    },
    {
      id: 'areas',
      label: 'Áreas de risco',
      value: `${model.farmsAtRisk}/${model.farmsRead}`,
      info: 'fazendas com dia de risco na janela',
      icon: 'location_on',
      tone: model.farmsAtRisk > 0 ? 'danger' : 'success',
    },
  ]
}

function ForecastStrip({ days }: { days: ForecastDayState[] }) {
  return (
    <div className="grid gap-x-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      {days.map((day) => {
        const icon = DAY_ICON[day.riskLevel] ?? DAY_ICON.NORMAL
        const rain = day.precipitationSumMm ?? 0
        return (
          <div
            key={day.date}
            className={`flex flex-col items-center gap-[3px] rounded-[8px] py-1.5 ${day.riskLevel === 'CRITICAL' ? 'bg-danger-soft' : day.riskLevel === 'ATTENTION' ? 'bg-brand-soft' : ''}`}
          >
            <span className="text-[8.5px] font-bold uppercase text-ink-soft">
              {WEEKDAY_SHORT[new Date(`${day.date}T12:00:00Z`).getUTCDay()]}
            </span>
            <Icon name={icon.name} className={`text-[16px] ${icon.className}`} />
            <span className="text-[10px] font-extrabold leading-none text-ink">
              {day.tempMaxC != null ? `${day.tempMaxC.toFixed(0)}°` : '—'}
            </span>
            <span className={`text-[8.5px] font-bold leading-none ${rain > 0 ? 'text-brand-dark' : 'text-ink-soft opacity-60'}`}>
              {rain > 0 ? `${rain.toFixed(0)}mm` : '—'}
            </span>
            <span className="font-mono text-[8px] font-bold tabular-nums text-ink-soft">{shortDate(day.date)}</span>
          </div>
        )
      })}
    </div>
  )
}


/** Quadro isolado por assunto — clima OU máquinas, nunca os dois juntos, para
 * quem olha rápido separar "o que o tempo vai fazer" de "o que está exposto". */
function FactBox({
  icon,
  label,
  info,
  tone,
  rows,
}: {
  icon: string
  label: string
  info: string
  tone: 'neutral' | 'warning' | 'danger'
  rows: { label: string; value: string }[]
}) {
  const toneClass =
    tone === 'danger'
      ? 'border-danger/25 bg-danger-soft/40'
      : tone === 'warning'
        ? 'border-warning/25 bg-warning-soft/40'
        : 'border-line bg-surface-subtle/60'
  const iconToneClass =
    tone === 'danger' ? 'bg-danger-soft text-danger-dark' : tone === 'warning' ? 'bg-warning-soft text-warning-dark' : 'bg-surface text-ink-soft'

  return (
    <div className={`min-w-0 rounded-[12px] border p-4 ${toneClass}`}>
      <p className="m-0 flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
        <span className={`grid size-6 shrink-0 place-items-center rounded-[7px] ${iconToneClass}`}>
          <Icon name={icon} className="text-[14px]" />
        </span>
        {label}
        <InfoTooltip text={info} />
      </p>
      <dl className="m-0 mt-3 flex flex-col gap-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0 truncate text-[11.5px] font-semibold text-ink-muted">{row.label}</dt>
            <dd className="m-0 shrink-0 text-[13px] font-extrabold tabular-nums text-ink">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ChainCard({ chain }: { chain: ClimateChain }) {
  const critical = chain.severity === 'CRITICAL'
  const exposedTotal = chain.exposure.field + chain.exposure.transit

  return (
    <Card className={`min-w-0 overflow-hidden p-0 ${critical ? 'border-danger/30' : 'border-warning/30'}`}>
      <span aria-hidden="true" className={`block h-[3px] w-full ${critical ? 'bg-danger' : 'bg-warning'}`} />
      <div className="p-5 sm:p-6">
        <div className="flex flex-col items-start gap-1.5">
          <Chip tone={critical ? 'red' : 'amber'}>{critical ? 'Risco crítico' : 'Atenção'}</Chip>
          <h3 className="m-0 min-w-0 truncate text-[13px] font-semibold leading-tight text-ink-muted">{chain.farmName}</h3>
        </div>

        {/* Mesma faixa do StickyKpiHeader: rótulo pequeno em cima, ícone + valor
            embaixo, colunas separadas por divisória — um só padrão de "campo de
            dado" em toda a página, aqui e nos KPIs do topo. */}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-3 sm:divide-x sm:divide-line">
          <HeaderStat label="Localização" icon="location_on" value={chain.location || 'Não informada'} />
          {chain.cropType && <HeaderStat label="Cultura" icon="eco" value={chain.cropType} />}
          <HeaderStat label="Janela de risco" icon="calendar_month" value={chain.windowLabel} />
          <HeaderStat
            label="Risco operacional"
            icon="warning"
            value={String(chain.riskScore)}
            sub={chain.riskLabel}
            tone={critical ? 'text-danger-dark' : 'text-warning-dark'}
            info="Clima da janela + máquinas expostas + risco hídrico + nível publicado agora pelo servidor."
            variant="metric"
          />
        </div>

        <div className="mt-4 rounded-[12px] border border-line bg-surface-subtle/60 p-3">
          <ForecastStrip days={chain.days} />
        </div>

        {/* Clima e máquinas em quadros separados: são duas perguntas diferentes
            (o que o tempo vai fazer × o que está exposto a isso). */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <FactBox
            icon="water_drop"
            label="Clima"
            info={`Acumulado dos próximos ${HORIZON_DAYS} dias. Região de risco é o ranking de chuva prevista entre as fazendas do filtro.`}
            tone={critical ? 'danger' : 'warning'}
            rows={[
              { label: 'Região de risco', value: `${chain.rainRank}º de ${chain.rainRankTotal}` },
              { label: 'Chuva na janela', value: `${chain.rainMm.toFixed(0)} mm` },
              { label: 'Dias de risco', value: `${chain.riskDays.length} de ${HORIZON_DAYS}` },
              { label: 'Vento máx.', value: chain.windMaxKmh != null ? `${chain.windMaxKmh.toFixed(0)} km/h` : '—' },
              { label: 'Temp. máx.', value: chain.tempMaxC != null ? `${chain.tempMaxC.toFixed(0)}°C` : '—' },
              ...(chain.floodRisk ? [{ label: 'Enchente', value: FLOOD_LABEL[chain.floodRisk] ?? chain.floodRisk }] : []),
            ]}
          />
          <FactBox
            icon="agriculture"
            label="Máquinas & operação"
            info="Modo de operação cadastrado no equipamento (campo/transporte) e operações ACTIVE/PAUSED nessa fazenda agora. O app ainda não recebe agenda futura."
            tone={exposedTotal > 0 ? (critical ? 'danger' : 'warning') : 'neutral'}
            rows={[
              { label: 'De campo', value: String(chain.exposure.field) },
              { label: 'De transporte', value: String(chain.exposure.transit) },
              { label: 'Operações em curso', value: String(chain.exposure.running) },
              ...(chain.exposure.sample.length > 0 ? [{ label: 'Tipos na fazenda', value: chain.exposure.sample.join(', ') }] : []),
            ]}
          />
        </div>

        <div className={`mt-4 flex items-start gap-3 rounded-[12px] border px-4 py-3.5 ${critical ? 'border-danger/30 bg-danger-soft' : 'border-warning/30 bg-warning-soft'}`}>
          <Icon name="event_repeat" className={`mt-0.5 shrink-0 text-[17px] ${critical ? 'text-danger-dark' : 'text-warning-dark'}`} />
          <div className="min-w-0">
            <p className={`m-0 text-[12.5px] font-extrabold ${critical ? 'text-danger-dark' : 'text-warning-dark'}`}>
              {chain.nextSafeDate ? `Recomendação: reprogramar para ${shortDate(chain.nextSafeDate)}` : 'Recomendação: reavaliar amanhã'}
            </p>
            <p className={`m-0 mt-0.5 text-[11.5px] leading-snug ${critical ? 'text-danger-dark/90' : 'text-warning-dark/90'}`}>{chain.recommendation}</p>
          </div>
        </div>
      </div>
    </Card>
  )
}

function MetricRanking({
  icon,
  label,
  unit,
  rows,
  barClassName,
}: {
  icon: string
  label: string
  unit: string
  rows: { farmId: string; farmName: string; value: number }[]
  barClassName: string
}) {
  const max = Math.max(1, ...rows.map((row) => row.value))
  return (
    <div className="min-w-0">
      <p className="m-0 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
        <Icon name={icon} className="text-[14px]" /> {label}
      </p>
      <div className="mt-2.5 flex flex-col gap-2">
        {rows.length === 0 ? (
          <p className="m-0 text-[12px] text-ink-soft">Sem leitura no filtro atual.</p>
        ) : (
          rows.map((row) => (
            <div key={row.farmId} className="flex items-center gap-2.5">
              <span className="w-[96px] shrink-0 truncate text-[12px] font-bold text-ink">{row.farmName}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                <span className={`block h-full rounded-full ${barClassName}`} style={{ width: `${Math.max(6, (row.value / max) * 100)}%` }} />
              </div>
              <span className="w-16 shrink-0 text-right font-mono text-[11.5px] font-bold text-ink-soft">
                {row.value.toFixed(0)}
                {unit}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

/** Cultura + safra da fazenda selecionada (ZARC/MAPA) cruzadas com a janela de risco. */
function CropSeasonCard({ farmId, chain }: { farmId: string; chain: ClimateChain | null }) {
  const { window: plantingWindow, loading } = usePlantingWindow(farmId)

  if (loading) return <div className="h-24 animate-pulse rounded-[15px] bg-surface-subtle" />
  if (!plantingWindow) return null

  const conflict = chain != null && plantingWindow.isCurrentlyInWindow

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Cultura e safra</p>
          <h3 className="m-0 mt-1.5 flex items-center gap-1.5 text-[17px] font-extrabold tracking-tight text-ink">
            {plantingWindow.cropName} · safra {plantingWindow.safra}
            <InfoTooltip text={`Fonte: ${plantingWindow.source}, safra ${plantingWindow.safra} · Portaria ${plantingWindow.portaria}.`} />
          </h3>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-success-soft text-success-dark">
          <Icon name="eco" className="text-[20px]" />
        </span>
      </div>

      <p className="m-0 mt-3 text-[13px] leading-relaxed text-ink-muted">
        Janela de plantio indicada: <strong className="font-extrabold text-ink">{plantingWindow.windowLabel}</strong>,{' '}
        {plantingWindow.isCurrentlyInWindow
          ? 'dentro da janela agora'
          : plantingWindow.startsInDays === 1
            ? 'começa amanhã'
            : `começa em ${plantingWindow.startsInDays} dias`}
        , com risco climático de {plantingWindow.riskLevel}% no período. Veja o calendário cruzado com o risco climático no topo da página.
      </p>

      {conflict && (
        <div className="mt-3 flex items-start gap-3 rounded-[10px] border border-warning/30 bg-warning-soft px-4 py-3">
          <Icon name="priority_high" className="mt-0.5 text-[15px] text-warning-dark" />
          <p className="m-0 text-[11.5px] font-bold leading-snug text-warning-dark">
            A janela de plantio está aberta justamente com risco climático em {chain!.windowLabel}. O atraso aqui custa dia de
            safra, não só dia de máquina parada.
          </p>
        </div>
      )}
    </Card>
  )
}

/**
 * Calendário de topo, centralizado: cruza dois temas no mesmo mês — dia bom
 * pra plantio (ZARC) e dia com risco climático previsto (chuva/vento da
 * previsão pública) — em vez de dois blocos separados por fonte de dado.
 */
function SeasonRiskCalendar({ farmId, chain }: { farmId: string; chain: ClimateChain | null }) {
  const { window: plantingWindow, loading } = usePlantingWindow(farmId)
  const riskDates = useMemo(() => new Set((chain?.riskDays ?? []).map((day) => day.date)), [chain])

  if (loading) return <div className="mx-auto h-64 w-full max-w-[320px] animate-pulse rounded-[15px] bg-surface-subtle" />
  if (!plantingWindow) return null

  return <PlantingRiskCalendarCard plantingWindow={plantingWindow} riskDates={riskDates} className="flex h-full flex-col [&>:last-child]:mt-auto" />
}

const FLOOD_RISK_LABEL: Record<string, string> = { LOW: 'Baixo', MEDIUM: 'Médio', HIGH: 'Alto' }
const FLOOD_RISK_TONE: Record<string, ChipTone> = { LOW: 'green', MEDIUM: 'amber', HIGH: 'red' }

/** Vazão de rio (Open-Meteo Flood) e risco de enchente por fazenda — a leitura hídrica da mesma aba Clima. */
function HydricRiskCard({ rows }: { rows: { farmId: string; farmName: string; riverDischarge: number | null; floodRisk: string }[] }) {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Risco hídrico</p>
          <h3 className="m-0 mt-1.5 flex items-center gap-1.5 text-[17px] font-extrabold tracking-tight text-ink">
            Vazão de rio e risco de enchente
            <InfoTooltip text="Vazão do rio mais próximo (Open-Meteo Flood) por fazenda. Acima de 1.500 m³/s o risco de enchente sobe para médio; acima de 3.000 m³/s, para alto." size="sm" />
          </h3>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="water" className="text-[20px]" />
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 mt-5 text-[13.5px] text-ink-muted">Sem leitura de vazão de rio no filtro atual.</p>
      ) : (
        <ul className="m-0 mt-5 flex list-none flex-col gap-2.5 p-0">
          {rows.map((row) => (
            <li key={row.farmId} className="flex items-center gap-3 rounded-[10px] border border-line px-3.5 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold text-ink">{row.farmName}</span>
                <span className="block truncate text-[11.5px] text-ink-muted">
                  {row.riverDischarge != null ? `${row.riverDischarge.toFixed(0)} m³/s` : 'Vazão indisponível'}
                </span>
              </span>
              <Chip tone={FLOOD_RISK_TONE[row.floodRisk] ?? 'neutral'}>{FLOOD_RISK_LABEL[row.floodRisk] ?? row.floodRisk}</Chip>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function ClimateOperationView({
  model,
  weatherRows,
  loading,
  selectedFarmId,
}: {
  model: ClimateOperationModel
  weatherRows: FarmWeatherRow[]
  loading: boolean
  /** Fazenda única em foco, ou `null` quando o filtro está em "todas". */
  selectedFarmId: string | null
}) {
  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        {Array.from({ length: 2 }).map((_, index) => (
          <div key={index} className="h-56 animate-pulse rounded-[15px] bg-surface-subtle" />
        ))}
      </div>
    )
  }

  const heatRows = weatherRows
    .filter((row) => row.state?.tempC != null)
    .map((row) => ({ farmId: row.farmId, farmName: row.farmName, value: row.state!.tempC! }))
  const rainRows = model.chains
    .map((chain) => ({ farmId: chain.farmId, farmName: chain.farmName, value: chain.rainMm }))
    .concat(model.clearFarms.map((farm) => ({ farmId: farm.farmId, farmName: farm.farmName, value: 0 })))
  const windRows = weatherRows
    .filter((row) => row.state?.windGustKmh != null)
    .map((row) => ({ farmId: row.farmId, farmName: row.farmName, value: row.state!.windGustKmh! }))
  const hydricRows = weatherRows
    .filter((row) => row.state?.floodRisk && row.state.floodRisk !== 'UNAVAILABLE')
    .map((row) => ({ farmId: row.farmId, farmName: row.farmName, riverDischarge: row.state!.riverDischarge, floodRisk: row.state!.floodRisk! }))

  const focusChain = selectedFarmId ? model.chains.find((chain) => chain.farmId === selectedFarmId) ?? null : null

  const riskAreasCard = (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Áreas de risco</p>
          <h3 className="m-0 mt-1.5 flex items-center gap-1.5 text-[17px] font-extrabold tracking-tight text-ink">
            Onde o clima pesa mais
            <InfoTooltip text={`Chuva acumulada da janela de ${HORIZON_DAYS} dias. Calor e vento são a leitura de agora.`} size="sm" />
          </h3>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="map" className="text-[20px]" />
        </span>
      </div>
      <div className="mt-5 flex flex-col gap-5">
        <MetricRanking icon="water_drop" label="Chuva prevista" unit="mm" rows={rainRows} barClassName="bg-brand-site" />
        <MetricRanking icon="thermostat" label="Calor agora" unit="°C" rows={heatRows} barClassName="bg-danger" />
        <MetricRanking icon="air" label="Vento agora" unit="km/h" rows={windRows} barClassName="bg-warning" />
      </div>
    </Card>
  )

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {selectedFarmId ? (
        <div className="grid items-stretch gap-5 xl:grid-cols-2">
          <SeasonRiskCalendar farmId={selectedFarmId} chain={focusChain} />
          {riskAreasCard}
        </div>
      ) : (
        riskAreasCard
      )}

      <HydricRiskCard rows={hydricRows} />

      <div className="flex flex-col gap-3">
        <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Cadeia de risco</p>
        {model.chains.length === 0 ? (
          <Card className="flex items-center gap-3 p-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-success-soft text-success-dark">
              <Icon name="wb_sunny" className="text-[20px]" />
            </span>
            <div className="min-w-0">
              <p className="m-0 text-[14px] font-extrabold text-ink">
                Nenhuma fazenda com dia de risco climático nos próximos {HORIZON_DAYS} dias.
              </p>
              <p className="m-0 mt-0.5 text-[12px] text-ink-muted">
                {model.farmsRead > 0
                  ? `${model.farmsRead} ${model.farmsRead === 1 ? 'fazenda lida' : 'fazendas lidas'} na previsão. A operação pode seguir o plano.`
                  : 'Sem previsão lida no filtro atual.'}
              </p>
            </div>
          </Card>
        ) : (
          model.chains.map((chain) => <ChainCard key={chain.farmId} chain={chain} />)
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        {selectedFarmId && <CropSeasonCard farmId={selectedFarmId} chain={focusChain} />}

        {model.clearFarms.length > 0 && (
          <Card className="min-w-0 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Sem restrição</p>
                <h3 className="m-0 mt-1.5 text-[17px] font-extrabold tracking-tight text-ink">Onde dá para operar</h3>
              </div>
              <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-success-soft text-success-dark">
                <Icon name="check_circle" className="text-[20px]" />
              </span>
            </div>
            <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
              {model.clearFarms.map((farm) => (
                <li key={farm.farmId} className="flex items-center gap-3 rounded-[10px] border border-line px-3.5 py-2.5">
                  <Icon name="wb_sunny" className="shrink-0 text-[17px] text-success-dark" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold text-ink">{farm.farmName}</span>
                    <span className="block truncate text-[11px] text-ink-muted">{farm.location || 'Localização não informada'}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="flex items-center justify-end gap-1.5 px-4 py-2.5 text-[11px] font-bold text-ink-soft">
          Fontes dos dados
          <InfoTooltip
            align="right"
            text="Previsão e clima atual: Open-Meteo (dado público). Vazão de rio e risco de enchente: Open-Meteo Flood. Cultura e safra: Zoneamento Agrícola de Risco Climático (ZARC/MAPA). Exposição de máquinas: modo de operação cadastrado no equipamento e operações ACTIVE/PAUSED. O app ainda não recebe agenda futura de operação, então a leitura é sobre o que está configurado e o que está rodando agora, nunca sobre um agendamento que não existe."
          />
        </Card>
      </div>
    </div>
  )
}
