/**
 * StickyKpiHeader.tsx — cabeçalho fixo padrão das páginas do produtor.
 *
 * Junta em um único bloco o que a pessoa precisa ver sem rolar de volta: o
 * contexto (eyebrow + pergunta que a página responde) e a faixa de KPIs de
 * atenção, com ícone e índice de tendência. Fica grudado logo abaixo do Header
 * do shell (que é `sticky top-0`), então o offset acompanha a altura dele:
 * ~52px no mobile (MobileTopBar) e ~60px no desktop (Header ctx-bar).
 *
 * Ao rolar, o bloco condensa (título menor, meta escondida, KPIs em linha
 * rolável) pra não comer a tela — em telas pequenas isso é a diferença entre
 * cabeçalho útil e cabeçalho no caminho.
 */
import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import { InfoTooltip } from './InfoTooltip'

export type KpiTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger'

/** Direção do índice de tendência. `good` diz se essa direção é boa (verde),
 * ruim (vermelho) ou neutra (`null`) — quem monta o KPI é quem sabe: mais
 * chuva prevista é ruim, mais selo em dia é bom. */
export interface KpiTrend {
  direction: 'up' | 'down' | 'flat'
  label: string
  good: boolean | null
}

export interface HeaderKpi {
  id: string
  label: string
  value: string
  /** Explicação sob demanda, atrás do ícone "i" — não ocupa espaço fixo no card. */
  info: string
  icon: string
  tone: KpiTone
  trend?: KpiTrend
}

const VALUE_TONE: Record<KpiTone, string> = {
  neutral: 'text-ink',
  brand: 'text-brand-dark',
  success: 'text-success-dark',
  warning: 'text-warning-dark',
  danger: 'text-danger-dark',
}

const TREND_ICON: Record<KpiTrend['direction'], string> = {
  up: 'trending_up',
  down: 'trending_down',
  flat: 'trending_flat',
}

function trendClass(trend: KpiTrend): string {
  if (trend.good === null) return 'text-ink-soft'
  return trend.good ? 'text-success-dark' : 'text-danger-dark'
}

export interface HeaderGreeting {
  name: string
  imageUrl?: string | null
}

/** Bom dia/tarde/noite pelo horário local do navegador — sem fabricar fuso do servidor. */
function timeGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Bom dia'
  if (hour < 18) return 'Boa tarde'
  return 'Boa noite'
}

/** Avatar da saudação: foto do Clerk quando existe, senão a inicial do nome
 * sobre o tom da marca — nunca deixa o espaço vazio. */
function GreetingAvatar({ greeting, size }: { greeting: HeaderGreeting; size: number }) {
  if (greeting.imageUrl) {
    return (
      <img
        src={greeting.imageUrl}
        alt=""
        aria-hidden="true"
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full bg-brand-soft font-extrabold text-brand-dark"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
    >
      {greeting.name.charAt(0).toUpperCase()}
    </span>
  )
}

export function StickyKpiHeader({
  eyebrow,
  title,
  meta,
  greeting,
  kpis,
  loading = false,
}: {
  /** Opcional: quando o título já carrega o contexto sozinho, some com ele. */
  eyebrow?: string
  title: string
  meta?: string
  /** Saudação pessoal ("Olá, {nome}") com avatar — opcional, só nas páginas home da role. */
  greeting?: HeaderGreeting
  kpis: HeaderKpi[]
  loading?: boolean
}) {
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const onScroll = () => setCompact(window.scrollY > 120)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <div className="sticky top-[54px] z-30 -mx-4 border-b border-line bg-canvas/92 px-4 pb-3 backdrop-blur md:top-[61px] md:-mx-5 md:px-5 xl:-mx-8 xl:px-8">
      <div className="flex flex-col items-start pt-0 text-left transition-all duration-200">
        {eyebrow && !compact && (
          <p className="m-0 mb-2 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-brand">
            <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-brand-site" />
            {eyebrow}
          </p>
        )}
        {greeting && !compact && (
          <p className="m-0 mb-1.5 flex max-w-full items-center gap-2.5 italic leading-tight text-ink-muted">
            <GreetingAvatar greeting={greeting} size={44} />
            <span className="truncate text-[18px] font-bold">
              {timeGreeting()}, {greeting.name}!
            </span>
          </p>
        )}
        <h1
          className={`m-0 mb-3 max-w-full leading-[1.15] tracking-tight text-ink transition-all duration-200 ${greeting ? 'font-normal' : 'font-extrabold'} ${
            compact ? 'truncate text-[15px] sm:text-[17px]' : 'text-[clamp(18px,2.6vw,28px)]'
          }`}
        >
          {title}
        </h1>
        {meta && !compact && <p className="m-0 mt-1.5 max-w-[640px] text-[13px] leading-relaxed text-ink-muted">{meta}</p>}
      </div>

      <div
        className={`flex gap-4 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:grid md:gap-0 md:overflow-visible md:divide-x md:divide-line ${
          compact ? 'mt-1' : 'mt-1'
        } ${
          kpis.length >= 5 ? 'md:grid-cols-3 xl:grid-cols-6' : 'md:grid-cols-2 xl:grid-cols-4'
        }`}
      >
        {loading
          ? Array.from({ length: Math.max(3, kpis.length) }).map((_, index) => (
              <div key={index} className="h-[46px] w-[110px] shrink-0 animate-pulse rounded-[8px] bg-surface-subtle md:w-auto" />
            ))
          : kpis.map((kpi) => (
              <div key={kpi.id} className="flex shrink-0 flex-col gap-1 py-1 pl-1 pr-2 text-left md:px-3 md:first:pl-1">
                <span className="flex items-center justify-between gap-1.5">
                  <span className="min-w-0 truncate text-[8.5px] font-bold uppercase leading-tight tracking-[0.06em] text-ink-soft">
                    {kpi.label}
                  </span>
                  <InfoTooltip text={kpi.info} align="right" className="shrink-0" />
                </span>
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <Icon name={kpi.icon} className={`shrink-0 text-[15px] ${VALUE_TONE[kpi.tone]}`} />
                  <span className={`text-[21px] font-extrabold leading-none tabular-nums ${VALUE_TONE[kpi.tone]}`}>{kpi.value}</span>
                  {kpi.trend && (
                    <span className={`inline-flex min-w-0 shrink-0 items-center gap-0.5 whitespace-nowrap text-[10px] font-extrabold leading-none ${trendClass(kpi.trend)}`}>
                      <Icon name={TREND_ICON[kpi.trend.direction]} className="shrink-0 text-[12px]" />
                      {kpi.trend.label}
                    </span>
                  )}
                </span>
              </div>
            ))}
      </div>
    </div>
  )
}
