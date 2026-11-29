/**
 * portfolio-farm-list.tsx — agregação por fazenda do portfólio (P0.5).
 *
 * Linhas clicáveis fazem drill-down: selecionam a fazenda como filtro (`farmId`),
 * recarregando o portfólio escopado pelo backend. O analista vê somente o próprio
 * escopo de atribuição — o frontend nunca filtra além do que a API devolve.
 */
import type { AnalystPortfolio } from '../../lib/api'
import { formatScore, scoreColor } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'

export interface PortfolioFarmListProps {
  portfolio: AnalystPortfolio
  activeFarmId?: string
  onSelectFarm: (farmId: string | undefined) => void
}

export function PortfolioFarmList({ portfolio, activeFarmId, onSelectFarm }: PortfolioFarmListProps) {
  const farms = portfolio.byFarm

  if (farms.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-2 p-8 text-center">
        <Icon name="business" className="text-[28px] text-ink-soft" />
        <p className="m-0 text-[14px] text-ink-muted">Nenhuma fazenda no portfólio.</p>
      </Card>
    )
  }

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="m-0 text-[15px] font-extrabold text-ink">Agregação por fazenda</h3>
        {activeFarmId && (
          <Button variant="ghost" size="sm" onClick={() => onSelectFarm(undefined)}>
            Limpar fazenda
          </Button>
        )}
      </div>

      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {farms.map((farm) => {
          const active = activeFarmId === farm.farmId
          return (
            <li key={farm.farmId}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() => onSelectFarm(active ? undefined : farm.farmId)}
                className={`flex w-full items-center gap-3 rounded-[12px] border p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-hover ${
                  active ? 'border-brand-site bg-brand-soft' : 'border-line bg-surface-subtle hover:border-line-strong'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[14px] font-extrabold text-ink">{farm.farmName}</b>
                  <span className="block text-[12px] font-bold text-ink-muted">
                    {farm.inspectionCount} {farm.inspectionCount === 1 ? 'vistoria' : 'vistorias'} ·{' '}
                    {farm.equipmentCount} {farm.equipmentCount === 1 ? 'equipamento' : 'equipamentos'}
                  </span>
                </span>

                {farm.avgRiskScore != null ? (
                  <span
                    className="shrink-0 rounded-full bg-surface px-2.5 py-1 text-[13px] font-extrabold"
                    style={{ color: scoreColor(farm.avgRiskScore) }}
                  >
                    {formatScore(farm.avgRiskScore)}
                  </span>
                ) : (
                  <span className="shrink-0 text-[12px] font-bold text-ink-soft">—</span>
                )}

                <Icon name="chevron_right" className="shrink-0 text-[18px] text-ink-soft" />
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
