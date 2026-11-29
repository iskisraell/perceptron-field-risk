/**
 * review-queue-item.tsx — card compacto da fila de revisão (protótipo reviewer-flow).
 *
 * Versão compacta do ReviewCard para o painel de ~330px: título + hora, score +
 * motivo principal e chips dos motivos (DivergenceList). O revisor nunca vê nome
 * de operador/dono (LGPD).
 */

import type { PortfolioItem } from '../../lib/api'
import { formatDateTime, formatScore, scoreColor } from '../../lib/format'
import { InspectionStatusBadge } from '../ui/StatusBadge'
import { DivergenceList } from './divergence-list'
import { portfolioTriggers } from './triggers'

export interface ReviewQueueItemProps {
  item: PortfolioItem
  selected: boolean
  onSelect: (inspectionId: string) => void
}

export function ReviewQueueItem({ item, selected, onSelect }: ReviewQueueItemProps) {
  const eq = item.equipment
  const triggers = portfolioTriggers(item)
  const hasCriticalFailure = item.criticalFailuresCount != null && item.criticalFailuresCount >= 1

  const reason =
    item.divergence && item.divergence.length > 0
      ? 'divergência'
      : hasCriticalFailure
        ? 'falha crítica'
        : item.needsHumanReview
          ? 'revisão humana'
          : null

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(item.inspectionId)}
      className={`flex w-full cursor-pointer flex-col gap-2 rounded-[15px] border p-3.5 text-left shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-hover ${
        selected ? 'border-brand-site bg-brand-soft' : 'border-line bg-surface'
      }`}
    >
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-extrabold text-ink">
          {eq ? `${eq.make} ${eq.model}` : 'Equipamento'}
        </span>
        {item.submittedAt && (
          <time className="shrink-0 text-[11px] font-bold text-ink-soft">{formatDateTime(item.submittedAt)}</time>
        )}
      </span>

      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px]">
        {item.status && <InspectionStatusBadge status={item.status} />}
        {item.riskScore != null && (
          <span className="font-extrabold" style={{ color: scoreColor(item.riskScore) }}>
            Score {formatScore(item.riskScore)}
          </span>
        )}
        {reason && (
          <span className="text-ink-muted">· <span className="font-bold">{reason}</span></span>
        )}
      </span>

      <DivergenceList triggers={triggers} />
    </button>
  )
}
