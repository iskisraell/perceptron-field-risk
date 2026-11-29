/**
 * portfolio-equipment-table.tsx — leitura por ativo para o reviewer.
 *
 * O backend já entrega a prioridade e os dois tipos de score separados:
 * `assetScore` é o perfil vigente do ativo; `latestRiskScore` é a última vistoria.
 */
import { Link } from 'react-router-dom'
import type { AnalystPortfolio, AnalystPortfolioEquipment } from '../../lib/api'
import {
  classificationColor,
  classificationLabel,
  formatDate,
  formatScore,
  scoreColor,
} from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { TrendBadge } from '../ui/TrendBadge'

function inspectionSummary(item: AnalystPortfolioEquipment): string {
  const parts = [`${item.inspectionCount} ${item.inspectionCount === 1 ? 'vistoria' : 'vistorias'}`]
  if (item.pendingReviewCount > 0) parts.push(`${item.pendingReviewCount} aguardando decisão`)
  if (item.divergenceCount > 0) parts.push(`${item.divergenceCount} divergência${item.divergenceCount === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

function SignalChips({ item }: { item: AnalystPortfolioEquipment }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {item.pendingReviewCount > 0 && <Chip tone="amber">Revisar {item.pendingReviewCount}</Chip>}
      {item.highRiskInspectionCount > 0 && <Chip tone="red">Risco alto {item.highRiskInspectionCount}</Chip>}
      {item.divergenceCount > 0 && <Chip tone="amber">Divergência</Chip>}
      {item.sealStatus === 'ACTIVE' && <Chip tone="green">Selo ativo</Chip>}
      {item.pendingReviewCount === 0 && item.highRiskInspectionCount === 0 && item.divergenceCount === 0 && (
        <Chip tone="neutral">Sem alerta</Chip>
      )}
    </div>
  )
}

function AssetScore({ item }: { item: AnalystPortfolioEquipment }) {
  if (item.assetScore == null || item.assetClassification == null) {
    return <span className="text-[13px] font-bold text-ink-muted">Perfil indisponível</span>
  }

  return (
    <div className="flex items-center gap-2.5">
      <span
        className="grid size-10 shrink-0 place-items-center rounded-[10px] text-[16px] font-extrabold"
        style={{ color: scoreColor(item.assetScore), backgroundColor: 'var(--surface-subtle)' }}
      >
        {formatScore(item.assetScore)}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-ink-soft">Perfil do ativo</span>
        <span className="flex items-center gap-1.5 text-[13px] font-bold" style={{ color: classificationColor(item.assetClassification) }}>
          {classificationLabel(item.assetClassification)}
          {item.trend && <TrendBadge trend={item.trend} />}
        </span>
      </span>
    </div>
  )
}

function LatestInspection({ item }: { item: AnalystPortfolioEquipment }) {
  if (item.latestRiskScore == null || item.latestClassification == null) {
    return <span className="text-[13px] font-bold text-ink-muted">Sem vistoria analisada</span>
  }

  return (
    <div className="flex min-w-[118px] flex-col gap-0.5">
      <span className="text-[22px] font-extrabold leading-none" style={{ color: scoreColor(item.latestRiskScore) }}>
        {formatScore(item.latestRiskScore)}
      </span>
      <span className="text-[12px] font-bold" style={{ color: classificationColor(item.latestClassification) }}>
        {classificationLabel(item.latestClassification)}
      </span>
      {item.latestInspectionAt && <span className="text-[11.5px] text-ink-soft">{formatDate(item.latestInspectionAt)}</span>}
    </div>
  )
}

function EquipmentIdentity({ item }: { item: AnalystPortfolioEquipment }) {
  return (
    <div className="min-w-0">
      <span className="block truncate text-[14px] font-extrabold text-ink">
        {item.make} {item.model}
      </span>
      <span className="block truncate text-[12px] font-semibold text-ink-muted">
        {item.farmName} · {item.serialMasked}
      </span>
    </div>
  )
}

function MobileEquipmentCard({ item }: { item: AnalystPortfolioEquipment }) {
  return (
    <li className="rounded-[13px] border border-line bg-surface-subtle p-3.5">
      <div className="flex items-start justify-between gap-3">
        <EquipmentIdentity item={item} />
        <LatestInspection item={item} />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <AssetScore item={item} />
        <Link
          to={`/equipment/${item.equipmentId}`}
          className="inline-flex items-center gap-1 text-[12.5px] font-bold text-brand-dark hover:text-brand-site"
        >
          Abrir ativo <Icon name="arrow_forward" className="text-[16px]" />
        </Link>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        <span className="text-[12px] font-semibold text-ink-muted">{inspectionSummary(item)}</span>
        <SignalChips item={item} />
      </div>
    </li>
  )
}

export function PortfolioEquipmentTable({ portfolio }: { portfolio: AnalystPortfolio }) {
  const equipment = portfolio.byEquipment ?? []

  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h3 className="m-0 text-[16px] font-extrabold text-ink">Risco por equipamento</h3>
          <p className="m-0 mt-1 text-[12.5px] text-ink-muted">
            Priorizado por alertas, risco alto e recência. Os scores mantêm a origem explícita.
          </p>
        </div>
        <span className="rounded-full bg-surface-subtle px-3 py-1 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-soft">
          {equipment.length} ativos carregados
        </span>
      </div>

      {equipment.length === 0 ? (
        <p className="m-0 px-5 py-10 text-center text-[14px] text-ink-muted">Nenhum ativo corresponde aos filtros.</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-subtle text-[11px] font-bold uppercase tracking-[0.08em] text-ink-soft">
                  <th className="px-5 py-3">Ativo</th>
                  <th className="px-4 py-3">Perfil</th>
                  <th className="px-4 py-3">Última vistoria no recorte</th>
                  <th className="px-4 py-3">Sinais</th>
                  <th className="px-4 py-3" aria-label="Abrir ativo" />
                </tr>
              </thead>
              <tbody>
                {equipment.map((item) => (
                  <tr key={item.equipmentId} className="border-b border-line last:border-b-0 hover:bg-surface-subtle/70">
                    <td className="px-5 py-4 align-top">
                      <EquipmentIdentity item={item} />
                      <span className="mt-2 block text-[12px] font-semibold text-ink-soft">{inspectionSummary(item)}</span>
                    </td>
                    <td className="px-4 py-4 align-top"><AssetScore item={item} /></td>
                    <td className="px-4 py-4 align-top"><LatestInspection item={item} /></td>
                    <td className="max-w-[210px] px-4 py-4 align-top"><SignalChips item={item} /></td>
                    <td className="px-4 py-4 text-right align-top">
                      <Link
                        to={`/equipment/${item.equipmentId}`}
                        aria-label={`Abrir ativo ${item.make} ${item.model}`}
                        className="inline-grid size-9 place-items-center rounded-full text-ink-soft hover:bg-surface-subtle hover:text-ink"
                      >
                        <Icon name="arrow_forward" className="text-[18px]" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="m-0 flex list-none flex-col gap-2.5 p-3.5 md:hidden">
            {equipment.map((item) => <MobileEquipmentCard key={item.equipmentId} item={item} />)}
          </ul>
        </>
      )}
    </Card>
  )
}
