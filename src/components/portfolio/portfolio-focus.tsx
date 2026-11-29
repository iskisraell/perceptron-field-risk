/** portfolio-focus.tsx — sinais que merecem a atenção do reviewer. */
import { Link } from 'react-router-dom'
import type { AnalystPortfolio, AnalystPortfolioEquipment } from '../../lib/api'
import { formatScore, scoreColor } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'

function focusReason(item: AnalystPortfolioEquipment): string {
  if (item.pendingReviewCount > 0) return `${item.pendingReviewCount} vistoria${item.pendingReviewCount === 1 ? '' : 's'} aguardando decisão`
  if (item.highRiskInspectionCount > 0) return `${item.highRiskInspectionCount} vistoria${item.highRiskInspectionCount === 1 ? '' : 's'} em risco alto ou crítico`
  if (item.divergenceCount > 0) return `${item.divergenceCount} divergência${item.divergenceCount === 1 ? '' : 's'} no checklist`
  return 'Sem sinal prioritário no recorte atual'
}

function FocusRow({ item }: { item: AnalystPortfolioEquipment }) {
  const inspectionScore = item.latestRiskScore

  return (
    <li className="flex items-start gap-3 border-b border-line pb-3.5 last:border-b-0 last:pb-0">
      <span
        className="grid size-9 shrink-0 place-items-center rounded-[10px] text-[15px] font-extrabold"
        aria-label={inspectionScore == null ? 'Score da vistoria indisponível' : `Score da vistoria ${formatScore(inspectionScore)}`}
        style={{ color: inspectionScore == null ? 'var(--color-ink-soft)' : scoreColor(inspectionScore), backgroundColor: 'var(--surface-subtle)' }}
      >
        {inspectionScore == null ? '—' : formatScore(inspectionScore)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-extrabold text-ink">{item.make} {item.model}</span>
        <span className="mt-0.5 block truncate text-[12px] font-semibold text-ink-muted">{item.farmName}</span>
        <span className="mt-1 block text-[12px] leading-snug text-ink-muted">{focusReason(item)}</span>
      </span>
      <Link
        to={`/equipment/${item.equipmentId}`}
        aria-label={`Abrir ativo ${item.make} ${item.model}`}
        className="grid size-8 shrink-0 place-items-center rounded-full text-ink-soft hover:bg-surface-subtle hover:text-ink"
      >
        <Icon name="arrow_forward" className="text-[17px]" />
      </Link>
    </li>
  )
}

export function PortfolioFocus({ portfolio }: { portfolio: AnalystPortfolio }) {
  const focus = (portfolio.byEquipment ?? [])
    .filter((item) => item.pendingReviewCount > 0 || item.highRiskInspectionCount > 0 || item.divergenceCount > 0)
    .slice(0, 3)
  const profileCoverage = portfolio.summary.equipmentCount > 0
    ? `${portfolio.summary.equipmentWithProfileCount} de ${portfolio.summary.equipmentCount}`
    : '0'

  return (
    <Card className="flex min-w-0 flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="m-0 text-[16px] font-extrabold text-ink">Focos de revisão</h3>
          <p className="m-0 mt-1 text-[12.5px] text-ink-muted">O que merece uma decisão humana primeiro.</p>
        </div>
        <Icon name="priority_high" className="text-[21px] text-brand-site" />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-[11px] bg-danger-soft px-3 py-2.5">
          <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-danger-dark">Alertas</span>
          <strong className="mt-1 block text-[23px] leading-none text-danger-dark">{portfolio.summary.alertCount}</strong>
          <span className="mt-1 block text-[11.5px] text-danger-dark/80">eventos no recorte</span>
        </div>
        <div className="rounded-[11px] bg-warning-soft px-3 py-2.5">
          <span className="block text-[11px] font-bold uppercase tracking-[0.08em] text-warning-dark">Em revisão</span>
          <strong className="mt-1 block text-[23px] leading-none text-warning-dark">{portfolio.summary.pendingReviewCount}</strong>
          <span className="mt-1 block text-[11.5px] text-warning-dark/80">aguardando decisão</span>
        </div>
      </div>

      <div className="mt-5">
        {focus.length === 0 ? (
          <p className="m-0 text-[13.5px] text-ink-muted">Nenhum ativo precisa de atenção neste recorte.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3.5 p-0">{focus.map((item) => <FocusRow key={item.equipmentId} item={item} />)}</ul>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="font-semibold text-ink-muted">Perfis consolidados</span>
          <span className="font-extrabold text-ink">{profileCoverage}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="font-semibold text-ink-muted">Ativos com risco alto</span>
          <span className="font-extrabold text-danger-dark">{portfolio.summary.highRiskEquipmentCount}</span>
        </div>
      </div>

      <Button to="/reviewer" variant="outline" size="sm" className="mt-5 w-full">
        Abrir fila de revisão <Icon name="arrow_forward" className="text-[16px]" />
      </Button>
    </Card>
  )
}
