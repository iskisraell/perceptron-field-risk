/** portfolio-summary.tsx - KPIs do portfólio do analista. */
import type { AnalystPortfolio } from '../../lib/api'
import { Card } from '../ui/Card'

export function PortfolioSummary({ portfolio }: { portfolio: AnalystPortfolio }) {
  const { summary } = portfolio
  const stats = [
    {
      label: 'Equipamentos',
      value: summary.equipmentCount,
      caption: `${summary.equipmentWithProfileCount} com perfil consolidado`,
      tone: 'text-ink',
    },
    {
      label: 'Vistorias analisadas',
      value: summary.inspectionCount,
      caption: `média de risco ${summary.avgRiskScore == null ? 'indisponível' : summary.avgRiskScore}`,
      tone: 'text-ink',
    },
    {
      label: 'Em revisão',
      value: summary.pendingReviewCount,
      caption: 'aguardando decisão humana',
      tone: 'text-warning-dark',
    },
    {
      label: 'Alertas',
      value: summary.alertCount,
      caption: `${summary.highRiskEquipmentCount} ativos com risco alto ou crítico`,
      tone: 'text-danger-dark',
    },
    {
      label: 'Selos ativos',
      value: summary.activeSeals,
      caption: 'no escopo atual',
      tone: 'text-success-dark',
    },
  ] as const

  return (
    <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-5">
      {stats.map((stat) => (
        <Card key={stat.label} className="flex min-h-[116px] flex-col justify-between gap-2 p-5">
          <span className="text-[11px] font-bold uppercase tracking-[0.13em] text-ink-soft">{stat.label}</span>
          <span className={`text-[31px] font-extrabold leading-none tracking-tight ${stat.tone}`}>{stat.value}</span>
          <span className="text-[11.5px] font-semibold text-ink-muted">{stat.caption}</span>
        </Card>
      ))}
    </div>
  )
}
