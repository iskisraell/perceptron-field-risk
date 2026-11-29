import type { Trend } from '../../lib/api'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { TrendBadge } from '../ui/TrendBadge'
import type { ProducerOverviewModel } from './overview-data'

const TREND_BAR: Record<Trend, string> = {
  MELHORANDO: 'bg-success',
  ESTAVEL: 'bg-warning',
  PIORANDO: 'bg-danger',
  INSUFICIENTE: 'bg-line-strong',
}

export function TrendPanel({ overview }: { overview: ProducerOverviewModel }) {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start gap-2">
        <Icon name="timeline" className="mt-0.5 text-[19px] text-brand-site" />
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Direção</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">Tendência do risco</h2>
          <p className="m-0 mt-1 text-[13px] leading-relaxed text-ink-muted">Score caindo é uma tendência favorável.</p>
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-4">
        {overview.trendDistribution.map((item) => (
          <div key={item.trend} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <TrendBadge trend={item.trend} />
              <span className="text-[12px] font-extrabold text-ink-soft">{item.count} · {item.percentage}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-subtle">
              <span className={`overview-bar-grow block h-full rounded-full ${TREND_BAR[item.trend]} transition-[width] duration-500`} style={{ width: `${item.percentage}%` }} />
            </div>
          </div>
        ))}
      </div>

      <p className="m-0 mt-5 border-t border-line pt-4 text-[12px] leading-relaxed text-ink-muted">
        Série de tendência definida pelo backend. {overview.profilesLoaded > 0 ? `Há ${overview.trendDistribution.find((item) => item.trend === 'PIORANDO')?.count ?? 0} ativo(s) com score em alta.` : 'Ainda não há perfis carregados.'} Menor score é melhor.
      </p>
    </Card>
  )
}
