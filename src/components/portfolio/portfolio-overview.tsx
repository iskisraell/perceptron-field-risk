import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { AnalystPortfolioOverview, Classification } from '../../lib/api'
import { classificationColor, classificationLabel, formatScore, scoreColor, trendLabel } from '../../lib/format'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { Button } from '../ui/Button'
import { EvolutionPanel, type EvolutionRange } from '../overview/evolution-panel'
import type { OverviewEvolutionState } from '../overview/use-overview-evolution'

const CLASSIFICATIONS: Classification[] = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO']

export function PortfolioOverview({
  overview,
  activeFarmId,
  onSelectFarm,
}: {
  overview: AnalystPortfolioOverview
  activeFarmId?: string
  onSelectFarm: (farmId: string | undefined) => void
}) {
  const [evolutionRange, setEvolutionRange] = useState<EvolutionRange>({})
  const evolutionState: OverviewEvolutionState = {
    data: overview.evolution,
    loading: false,
    error: null,
    reload: async () => undefined,
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PortfolioOverviewSummary overview={overview} />

      <EvolutionPanel state={evolutionState} range={evolutionRange} onRangeChange={setEvolutionRange} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)]">
        <CurrentHealth overview={overview} />
        <FarmComparison overview={overview} activeFarmId={activeFarmId} onSelectFarm={onSelectFarm} />
      </div>

      <AttentionPanel overview={overview} />
    </div>
  )
}

function PortfolioOverviewSummary({ overview }: { overview: AnalystPortfolioOverview }) {
  const stats = [
    {
      label: 'Carteira ativa',
      value: overview.scope.equipmentCount,
      caption: `${overview.scope.farmCount} fazenda${overview.scope.farmCount === 1 ? '' : 's'} no escopo`,
      icon: 'agriculture',
      tone: 'text-ink',
    },
    {
      label: 'Vistorias no período',
      value: overview.metrics.inspectionCount,
      caption: `score médio ${overview.metrics.avgRiskScore == null ? 'indisponível' : overview.metrics.avgRiskScore}`,
      icon: 'fact_check',
      tone: 'text-ink',
    },
    {
      label: 'Em revisão',
      value: overview.metrics.pendingReviewCount,
      caption: 'aguardando decisão humana',
      icon: 'hourglass_top',
      tone: 'text-warning-dark',
    },
    {
      label: 'Alertas',
      value: overview.metrics.alertCount,
      caption: `${overview.metrics.highRiskEquipmentCount} ativos com risco alto`,
      icon: 'priority_high',
      tone: 'text-danger-dark',
    },
    {
      label: 'Perfis consolidados',
      value: `${overview.coverage.profileRate}%`,
      caption: `${overview.scope.equipmentWithProfileCount} de ${overview.scope.equipmentCount} equipamentos`,
      icon: 'verified',
      tone: 'text-brand-dark',
    },
    {
      label: 'Selos ativos',
      value: overview.scope.activeSealCount,
      caption: `${overview.coverage.sealRate}% da carteira`,
      icon: 'workspace_premium',
      tone: 'text-success-dark',
    },
  ] as const

  return (
    <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
      {stats.map((stat) => (
        <Card key={stat.label} className="flex min-h-[116px] flex-col justify-between gap-2 p-5">
          <span className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-[0.13em] text-ink-soft">
            {stat.label}
            <Icon name={stat.icon} className="text-[17px] text-ink-soft" />
          </span>
          <span className={`text-[30px] font-extrabold leading-none tracking-tight ${stat.tone}`}>{stat.value}</span>
          <span className="text-[11.5px] font-semibold text-ink-muted">{stat.caption}</span>
        </Card>
      ))}
    </div>
  )
}

function CurrentHealth({ overview }: { overview: AnalystPortfolioOverview }) {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Estado atual</p>
          <h2 className="m-0 mt-1.5 text-[18px] font-extrabold tracking-tight text-ink">Saúde do parque segurado</h2>
          <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-ink-muted">Distribuição pelo perfil vigente de cada equipamento.</p>
        </div>
        <Icon name="donut_large" className="text-[22px] text-brand-site" />
      </div>

      <ul className="m-0 mt-5 flex list-none flex-col gap-4 p-0">
        {CLASSIFICATIONS.map((classification) => {
          const item = overview.profileDistribution.find((row) => row.classification === classification)
          const count = item?.count ?? 0
          const averageScore = item?.averageScore
          return (
            <li key={classification} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="flex items-center gap-2 font-bold text-ink">
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: classificationColor(classification) }} />
                  {classificationLabel(classification)}
                </span>
                <span className="font-extrabold tabular-nums text-ink">
                  {count} <span className="font-semibold text-ink-soft">{averageScore == null ? '· sem score médio' : `· média ${formatScore(averageScore)}`}</span>
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
                <div
                  className="h-full rounded-full transition-[width] duration-500"
                  style={{ width: `${overview.scope.equipmentCount > 0 ? (count / overview.scope.equipmentCount) * 100 : 0}%`, backgroundColor: classificationColor(classification) }}
                />
              </div>
            </li>
          )
        })}
      </ul>

      <div className="mt-5 flex items-center gap-2 border-t border-line pt-4 text-[12px] font-semibold text-ink-muted">
        <Icon name="info" className="text-[16px]" />
        Perfil é o estado atual do ativo. A evolução acima usa scores de vistorias.
      </div>
    </Card>
  )
}

function FarmComparison({
  overview,
  activeFarmId,
  onSelectFarm,
}: {
  overview: AnalystPortfolioOverview
  activeFarmId?: string
  onSelectFarm: (farmId: string | undefined) => void
}) {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Comparação de carteira</p>
          <h2 className="m-0 mt-1.5 text-[18px] font-extrabold tracking-tight text-ink">Onde concentrar a leitura?</h2>
          <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-ink-muted">Clique em uma fazenda para filtrar toda a visão.</p>
        </div>
        <Icon name="bar_chart" className="text-[22px] text-brand-site" />
      </div>

      <div className="mt-5 flex flex-col gap-2.5">
        {overview.byFarm.length === 0 ? (
          <p className="m-0 rounded-[11px] bg-surface-subtle px-3 py-4 text-[13px] text-ink-muted">Nenhuma fazenda no escopo atual.</p>
        ) : overview.byFarm.map((farm) => {
          const selected = activeFarmId === farm.farmId
          return (
            <button
              key={farm.farmId}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectFarm(selected ? undefined : farm.farmId)}
              className={`group flex min-w-0 flex-col gap-2 rounded-[11px] border px-3.5 py-3 text-left transition ${selected ? 'border-brand-site/40 bg-brand-soft/60' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-subtle'}`}
            >
              <span className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-[13px] font-extrabold text-ink">{farm.farmName}</span>
                <span className="shrink-0 text-[13px] font-extrabold tabular-nums" style={{ color: farm.avgRiskScore == null ? 'var(--color-ink-soft)' : scoreColor(farm.avgRiskScore) }}>
                  {farm.avgRiskScore == null ? '—' : formatScore(farm.avgRiskScore)}
                </span>
              </span>
              <span className="flex items-center justify-between gap-3 text-[11px] font-semibold text-ink-muted">
                <span>{farm.equipmentCount} equip. · {farm.inspectionCount} vistoria{farm.inspectionCount === 1 ? '' : 's'}</span>
                <span>{farm.coverageRate}% perfil</span>
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
                <span className="block h-full rounded-full bg-brand-site transition-[width] duration-500" style={{ width: `${farm.avgRiskScore ?? 0}%` }} />
              </span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

function AttentionPanel({ overview }: { overview: AnalystPortfolioOverview }) {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-danger-dark">Leitura acionável</p>
          <h2 className="m-0 mt-1.5 text-[18px] font-extrabold tracking-tight text-ink">Prioridades da carteira</h2>
          <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-ink-muted">Ativos com revisão, risco alto ou divergências no período escolhido.</p>
        </div>
        <Button to="/reviewer" variant="outline" size="sm">
          Abrir fila de revisão <Icon name="arrow_forward" className="text-[16px]" />
        </Button>
      </div>

      {overview.attention.length === 0 ? (
        <div className="mt-5 flex items-center gap-2 rounded-[11px] bg-success-soft px-3.5 py-3 text-[13px] font-semibold text-success-dark">
          <Icon name="check_circle" className="text-[19px]" /> Nenhum ativo tem sinal prioritário neste período.
        </div>
      ) : (
        <div className="mt-5 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {overview.attention.map((item) => (
            <Link
              key={item.equipmentId}
              to={`/equipment/${item.equipmentId}`}
              className="group flex min-w-0 items-start gap-3 rounded-[11px] border border-line bg-surface-subtle/55 p-3.5 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface"
            >
              <span
                className="grid size-9 shrink-0 place-items-center rounded-[10px] text-[14px] font-extrabold"
                style={{ color: item.latestRiskScore == null ? 'var(--color-ink-soft)' : scoreColor(item.latestRiskScore), backgroundColor: 'var(--surface)' }}
                aria-label={item.latestRiskScore == null ? 'Score da vistoria indisponível' : `Score da vistoria ${formatScore(item.latestRiskScore)}`}
              >
                {item.latestRiskScore == null ? '—' : formatScore(item.latestRiskScore)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-extrabold text-ink">{item.make} {item.model}</span>
                <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-muted">{item.farmName}</span>
                <span className="mt-1 block text-[11.5px] leading-snug text-ink-muted">{attentionReason(item)}</span>
                <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10.5px] font-bold text-ink-soft">
                  {item.assetScore != null && <span>Perfil {formatScore(item.assetScore)}</span>}
                  {item.trend && <span>{trendLabel(item.trend)}</span>}
                  {item.latestClassification && <span>{classificationLabel(item.latestClassification)}</span>}
                </span>
              </span>
              <Icon name="chevron_right" className="mt-1 shrink-0 text-[17px] text-ink-soft transition group-hover:text-ink" />
            </Link>
          ))}
        </div>
      )}

      <p className="m-0 mt-5 border-t border-line pt-4 text-[11.5px] font-semibold text-ink-muted">
        A prioridade combina sinais devolvidos pelo backend. Ela não substitui a decisão humana nem cria uma classificação nova.
      </p>
    </Card>
  )
}

function attentionReason(item: AnalystPortfolioOverview['attention'][number]): string {
  const reasons: string[] = []
  if (item.pendingReviewCount > 0) reasons.push(`${item.pendingReviewCount} em revisão`)
  if (item.highRiskInspectionCount > 0) reasons.push(`${item.highRiskInspectionCount} risco alto`)
  if (item.divergenceCount > 0) reasons.push(`${item.divergenceCount} divergência${item.divergenceCount === 1 ? '' : 's'}`)
  return reasons.join(' · ')
}
