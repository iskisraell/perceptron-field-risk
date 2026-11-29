import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { FleetEvolutionDriver, FleetEvolutionPoint } from '../../lib/api'
import { formatScore, scoreColor } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import type { OverviewEvolutionState } from './use-overview-evolution'

type DriverFilter = 'ALL' | 'ABOVE' | 'BELOW'
export interface EvolutionRange {
  from?: string
  to?: string
}

const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit' })
const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

/** Botão que abre um popover: seta de ano no topo, quadradinhos de mês embaixo. */
function MonthYearPicker({ iso, onChange, ariaLabel }: { iso?: string; onChange: (iso: string | undefined) => void; ariaLabel: string }) {
  const parsed = iso ? new Date(iso) : null
  const currentYear = new Date().getFullYear()
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(parsed ? parsed.getUTCFullYear() : currentYear)
  const [align, setAlign] = useState<'left' | 'right'>('left')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverWidth = 220

  useEffect(() => {
    if (!open) return
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  function pick(monthIndex: number) {
    onChange(new Date(Date.UTC(viewYear, monthIndex, 1)).toISOString())
    setOpen(false)
  }

  const label = parsed ? `${MONTH_NAMES[parsed.getUTCMonth()]}/${parsed.getUTCFullYear()}` : ariaLabel

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setViewYear(parsed ? parsed.getUTCFullYear() : currentYear)
          const rect = triggerRef.current?.getBoundingClientRect()
          if (rect && rect.left + popoverWidth > window.innerWidth - 12) setAlign('right')
          else setAlign('left')
          setOpen((v) => !v)
        }}
        aria-label={ariaLabel}
        className={`min-h-8 rounded-[7px] border border-line bg-surface-subtle px-2.5 text-[11.5px] font-bold transition ${parsed ? 'text-ink' : 'text-ink-soft'}`}
      >
        {label}
      </button>
      {open && (
        <div className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-[calc(100%+6px)] z-[70] w-[220px] rounded-[12px] border border-line bg-surface p-3 shadow-[0_18px_40px_rgba(16,24,40,0.18)]`}>
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setViewYear((y) => y - 1)} className="grid size-7 place-items-center rounded-[7px] text-ink-soft hover:bg-surface-subtle hover:text-ink">
              <Icon name="chevron_left" className="text-[16px]" />
            </button>
            <span className="font-mono text-[13px] font-extrabold text-ink">{viewYear}</span>
            <button type="button" onClick={() => setViewYear((y) => y + 1)} className="grid size-7 place-items-center rounded-[7px] text-ink-soft hover:bg-surface-subtle hover:text-ink">
              <Icon name="chevron_right" className="text-[16px]" />
            </button>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-1.5">
            {MONTH_NAMES.map((name, index) => {
              const selected = parsed && parsed.getUTCFullYear() === viewYear && parsed.getUTCMonth() === index
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => pick(index)}
                  className={`min-h-9 rounded-[8px] text-[12px] font-bold transition ${selected ? 'bg-brand-site text-white' : 'text-ink hover:bg-surface-subtle'}`}
                >
                  {name}
                </button>
              )
            })}
          </div>
          {parsed && (
            <button type="button" onClick={() => { onChange(undefined); setOpen(false) }} className="mt-2 w-full rounded-[8px] py-1.5 text-center text-[11px] font-bold text-ink-soft hover:bg-surface-subtle hover:text-ink">
              Limpar
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function EvolutionPanel({
  state,
  range,
  onRangeChange,
}: {
  state: OverviewEvolutionState
  range: EvolutionRange
  onRangeChange: (range: EvolutionRange) => void
}) {
  const [selectedAt, setSelectedAt] = useState<string | null>(null)
  const [driverFilter, setDriverFilter] = useState<DriverFilter>('ALL')
  const points = state.data?.points ?? []
  const selectedPoint = points.find((point) => point.at === selectedAt) ?? points[points.length - 1] ?? null

  return (
    <Card className="min-w-0 overflow-hidden border-brand-site/20 bg-surface p-5 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-1.5">
          <h2 className="m-0 text-[19px] font-extrabold tracking-tight text-ink">Risco operacional da frota</h2>
          <span className="group relative inline-flex">
            <Icon name="info" className="cursor-help text-[15px] text-ink-soft" />
            <span className="pointer-events-none absolute left-1/2 top-full z-10 mt-2 w-[230px] -translate-x-1/2 rounded-[10px] border border-line bg-surface p-2.5 text-[11.5px] font-normal normal-case leading-snug text-ink-muted opacity-0 shadow-card transition-opacity duration-150 group-hover:opacity-100">
              A média mostra o rumo. Clique em um mês para entender quem puxou a curva.
            </span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <MonthYearPicker iso={range.from} onChange={(from) => onRangeChange({ ...range, from })} ariaLabel="De" />
            <span className="text-[11px] text-ink-soft">até</span>
            <MonthYearPicker iso={range.to} onChange={(to) => onRangeChange({ ...range, to })} ariaLabel="Até" />
          </div>
        </div>
      </header>

      {state.loading ? (
        <MacroLoading />
      ) : state.error ? (
        <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-warning/25 bg-warning-soft px-4 py-4 text-[13px] text-warning-dark">
          <span className="inline-flex items-center gap-2"><Icon name="error" className="text-[20px]" />{state.error}</span>
          <Button variant="ghost" size="sm" onClick={() => void state.reload()}>Tentar de novo</Button>
        </div>
      ) : !selectedPoint ? (
        <div className="mt-5 flex items-center gap-3 rounded-[12px] bg-surface-subtle px-4 py-4 text-[13px] text-ink-muted">
          <Icon name="timeline" className="text-[20px]" /> Ainda não há vistorias com score no período para desenhar a média.
        </div>
      ) : (
        <div className="mt-6 grid min-w-0 items-stretch gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]">
          <div className="flex min-h-0 min-w-0 flex-col">
            <MacroSummary point={selectedPoint} points={points} periodAverage={state.data?.averageRiskScore ?? null} />
            <FleetMeanChart points={points} selectedAt={selectedPoint.at} onSelect={setSelectedAt} />
          </div>
          <DriverRail point={selectedPoint} filter={driverFilter} onFilterChange={setDriverFilter} />
        </div>
      )}

      <footer className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[12px] font-semibold text-ink-muted">
        <span className="inline-flex items-center gap-1.5"><Icon name="info" className="text-[16px]" /> Média mensal por equipamento, a partir das vistorias. Não é o score do perfil do ativo.</span>
        <Link to="/analises" className="inline-flex items-center gap-1 text-brand-dark hover:text-brand-site">Ver análises <Icon name="arrow_forward" className="text-[16px]" /></Link>
      </footer>
    </Card>
  )
}

function MacroLoading() {
  return (
    <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]" aria-label="Carregando evolução da frota">
      <div className="h-[275px] animate-pulse rounded-[13px] bg-surface-subtle" />
      <div className="h-[275px] animate-pulse rounded-[13px] bg-surface-subtle" />
    </div>
  )
}

function MacroSummary({ point, points, periodAverage }: { point: FleetEvolutionPoint; points: FleetEvolutionPoint[]; periodAverage: number | null }) {
  const index = points.findIndex((item) => item.at === point.at)
  const previous = index > 0 ? points[index - 1] : null
  const delta = previous ? point.averageRiskScore - previous.averageRiskScore : null

  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex flex-wrap items-baseline gap-3">
          <strong className="text-[42px] font-extrabold leading-none tracking-tight tabular-nums" style={{ color: scoreColor(point.averageRiskScore) }}>{formatScore(point.averageRiskScore)}</strong>
          {delta != null && <span className={`inline-flex items-center gap-1 text-[12px] font-extrabold ${delta <= 0 ? 'text-success-dark' : 'text-danger-dark'}`}>
            <Icon name={delta <= 0 ? 'trending_down' : 'trending_up'} className="text-[16px]" />
            {delta > 0 ? '+' : ''}{delta} vs mês anterior
          </span>}
        </div>
      </div>
      {periodAverage != null && (
        <div className="text-right">
          <div className="text-[18px] font-extrabold leading-none tabular-nums text-ink">{periodAverage}</div>
          <span className="mt-1 block text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-soft">média no período</span>
        </div>
      )}
    </div>
  )
}

function FleetMeanChart({ points, selectedAt, onSelect }: { points: FleetEvolutionPoint[]; selectedAt: string; onSelect: (at: string) => void }) {
  const chartAreaRef = useRef<HTMLDivElement>(null)
  const [chartSize, setChartSize] = useState({ width: 780, height: 250 })
  const width = 780

  useEffect(() => {
    const chartArea = chartAreaRef.current
    if (!chartArea) return

    const updateChartSize = () => {
      const { width: measuredWidth, height: measuredHeight } = chartArea.getBoundingClientRect()
      if (measuredWidth > 0 && measuredHeight > 0) {
        setChartSize({ width: measuredWidth, height: measuredHeight })
      }
    }

    updateChartSize()
    const observer = new ResizeObserver(updateChartSize)
    observer.observe(chartArea)
    return () => observer.disconnect()
  }, [])

  // O viewBox acompanha a proporção real do espaço disponível. Assim a linha
  // usa a altura da coluna sem deformar textos, pontos ou ícones do SVG.
  const height = Math.max(250, Math.round(chartSize.height * (width / chartSize.width)))
  const padding = { top: 22, right: 14, bottom: 42, left: 38 }
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const coords = points.map((point, index) => ({
    point,
    x: points.length === 1 ? padding.left + plotWidth / 2 : padding.left + (index / (points.length - 1)) * plotWidth,
    y: padding.top + ((100 - point.averageRiskScore) / 100) * plotHeight,
  }))
  const path = coords.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`).join(' ')
  const area = `${path} L ${coords[coords.length - 1].x.toFixed(2)} ${height - padding.bottom} L ${coords[0].x.toFixed(2)} ${height - padding.bottom} Z`

  return (
    <div className="mt-5 flex min-h-[320px] min-w-0 flex-1 flex-col overflow-hidden rounded-[13px] border border-line bg-surface-subtle/60 p-3 sm:p-4">
      <div className="mb-2 flex items-center justify-between gap-3 text-[10px] font-bold uppercase tracking-[0.1em] text-ink-soft">
        <span className="inline-flex items-center gap-1"><Icon name="trending_up" className="text-[14px]" />100 · maior risco</span>
        <span className="inline-flex items-center gap-1">0 · menor risco <Icon name="trending_down" className="text-[14px]" /></span>
      </div>
      <div ref={chartAreaRef} className="min-h-0 min-w-0 flex-1">
        <svg viewBox={`0 0 ${width} ${height}`} className="block h-full min-h-[260px] w-full" role="img" aria-label="Média mensal do score de risco operacional da frota. Clique em um ponto para ver os outliers.">
        <defs>
          <linearGradient id="fleet-risk-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--color-brand-site)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--color-brand-site)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[100, 75, 50, 25, 0].map((value) => {
          const y = padding.top + ((100 - value) / 100) * plotHeight
          return <g key={value}><path d={`M ${padding.left} ${y} H ${width - padding.right}`} stroke="var(--line)" strokeWidth="0.8" strokeDasharray="3 5" /><text x="0" y={y + 3} fill="var(--ink-soft)" fontSize="10" fontWeight="700">{value}</text></g>
        })}
        <path d={area} fill="url(#fleet-risk-area)" />
        <path d={path} pathLength="1" fill="none" stroke="var(--color-brand-site)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="overview-sparkline-line" />
        {coords.map(({ point, x, y }, index) => {
          const selected = point.at === selectedAt
          const showLabel = points.length <= 7 || selected || index % 2 === 0 || index === points.length - 1
          return (
            <g key={point.at}>
              {selected && <circle cx={x} cy={y} r="9" fill="var(--color-brand-site)" opacity="0.12" />}
              <circle
                cx={x}
                cy={y}
                r={selected ? 5.5 : 4}
                fill="var(--surface)"
                stroke={selected ? 'var(--color-brand-site)' : scoreColor(point.averageRiskScore)}
                strokeWidth={selected ? 2.5 : 1.8}
                className="cursor-pointer transition-[r] duration-200 hover:[r:6px]"
                role="button"
                tabIndex={0}
                aria-label={`${formatMonth(point.at)}: score médio ${formatScore(point.averageRiskScore)}. Selecionar mês.`}
                onClick={() => onSelect(point.at)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect(point.at)
                  }
                }}
              />
              {showLabel && <text x={x} y={height - 14} fill="var(--ink-soft)" fontSize="10" fontWeight={selected ? '800' : '600'} textAnchor="middle">{formatMonth(point.at)}</text>}
            </g>
          )
        })}
        </svg>
      </div>
    </div>
  )
}

function DriverRail({ point, filter, onFilterChange }: { point: FleetEvolutionPoint; filter: DriverFilter; onFilterChange: (filter: DriverFilter) => void }) {
  const drivers = point.outliers.filter((driver) => filter === 'ALL' || driver.direction === filter)

  return (
    <aside className="min-w-0 rounded-[13px] border border-line bg-surface-subtle/60 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-danger-dark">Leitura do ponto</p>
          <h3 className="m-0 mt-1.5 text-[17px] font-extrabold tracking-tight text-ink">Quem mexeu na média?</h3>
          <p className="m-0 mt-1 text-[12px] leading-relaxed text-ink-muted">Outliers de {formatMonth(point.at)}. Clique para abrir o equipamento.</p>
        </div>
        <Icon name="filter_list" className="mt-0.5 text-[19px] text-ink-soft" />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-1 rounded-[10px] border border-line bg-surface p-1" role="group" aria-label="Filtrar outliers">
        <FilterButton active={filter === 'ALL'} onClick={() => onFilterChange('ALL')}>Todos</FilterButton>
        <FilterButton active={filter === 'ABOVE'} onClick={() => onFilterChange('ABOVE')} icon="trending_up">Acima</FilterButton>
        <FilterButton active={filter === 'BELOW'} onClick={() => onFilterChange('BELOW')} icon="trending_down">Abaixo</FilterButton>
      </div>

      {drivers.length === 0 ? (
        <div className="mt-4 rounded-[10px] bg-surface px-3 py-4 text-center text-[12px] font-semibold text-ink-muted">Nenhum equipamento nessa leitura.</div>
      ) : (
        <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
          {drivers.map((driver) => <DriverRow key={driver.equipmentId} driver={driver} />)}
        </ul>
      )}

      <p className="m-0 mt-4 border-t border-line pt-3 text-[11.5px] leading-relaxed text-ink-muted">A média usa todos os equipamentos com vistoria no mês. A lista mostra os maiores desvios, não uma causa inferida.</p>
    </aside>
  )
}

function FilterButton({ active, icon, onClick, children }: { active: boolean; icon?: string; onClick: () => void; children: string }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={`flex min-h-8 items-center justify-center gap-1 rounded-[8px] px-2 text-[11px] font-extrabold transition ${active ? 'bg-brand-site text-white shadow-sm' : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'}`}>
    {icon && <Icon name={icon} className="text-[14px]" />}{children}
  </button>
}

function DriverRow({ driver }: { driver: FleetEvolutionDriver }) {
  const above = driver.direction === 'ABOVE'
  return (
    <li>
      <Link to={`/equipment/${driver.equipmentId}`} className="group flex items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3 py-2.5 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface-subtle" aria-label={`Abrir ${driver.make} ${driver.model}. Score médio ${formatScore(driver.averageRiskScore)}.`}>
        <span className={`grid size-8 shrink-0 place-items-center rounded-[9px] ${above ? 'bg-danger-soft text-danger-dark' : 'bg-success-soft text-success-dark'}`}>
          <Icon name={above ? 'trending_up' : 'trending_down'} className="text-[17px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-extrabold text-ink">{driver.make} {driver.model}</span>
          <span className="mt-0.5 block truncate text-[11px] font-semibold text-ink-muted">{above ? 'puxa o risco para cima' : 'fica abaixo da média'} · {driver.inspectionCount} {driver.inspectionCount === 1 ? 'vistoria' : 'vistorias'}</span>
        </span>
        <span className="shrink-0 text-right">
          <strong className="block text-[15px] font-extrabold tabular-nums" style={{ color: scoreColor(driver.averageRiskScore) }}>{formatScore(driver.averageRiskScore)}</strong>
          <span className={`block text-[10px] font-extrabold tabular-nums ${above ? 'text-danger-dark' : 'text-success-dark'}`}>{driver.deltaFromMean > 0 ? '+' : ''}{driver.deltaFromMean} pts</span>
        </span>
        <Icon name="chevron_right" className="shrink-0 text-[16px] text-ink-soft transition group-hover:text-ink" />
      </Link>
    </li>
  )
}

function formatMonth(value: string): string {
  return monthFormatter.format(new Date(value)).replace('.', '')
}
