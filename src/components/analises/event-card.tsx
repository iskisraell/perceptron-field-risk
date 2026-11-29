/**
 * event-card.tsx — card de um evento de análise (calendário/agenda).
 *
 * Consome um `CalendarEvent` cru da API (P0). A UI formata SOMENTE:
 * - status via `InspectionStatusBadge` (INSPECTION_STATUS_META, C8);
 * - score/classificação via `ScoreRing`/`Chip`/`classificationLabel` — escala visual,
 *   NUNCA re-agrega risco (o backend é o guardião).
 */
import { Link } from 'react-router-dom'
import { type CalendarEvent, type Classification } from '../../lib/api'
import { Icon } from '../ui/Icon'
import { Chip, type ChipTone } from '../ui/Chip'
import { ScoreRing } from '../ui/ScoreRing'
import { InspectionStatusBadge } from '../ui/StatusBadge'
import { classificationLabel, formatDateTime } from '../../lib/format'

const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  BAIXO: 'green',
  MODERADO: 'amber',
  ALTO: 'red',
  CRITICO: 'red',
}

export function EventCard({
  event,
  equipmentName,
  className = '',
  compact = false,
}: {
  event: CalendarEvent
  equipmentName?: string
  className?: string
  compact?: boolean
}) {
  return (
    <Link
      to={`/inspections/${event.inspectionId}`}
      className={`group block rounded-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${className}`}
      aria-label={`Abrir vistoria de ${equipmentName ?? 'equipamento'} em ${formatDateTime(event.occurredAt)}`}
    >
      <div className={`flex min-w-0 flex-col overflow-hidden rounded-[13px] border border-line bg-surface transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-line-strong group-hover:shadow-hover ${compact ? 'gap-3 p-3.5' : 'gap-3.5 p-4 sm:p-5'}`}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1">
            <span className="block break-words text-[15px] font-extrabold leading-tight text-ink">
              {equipmentName ?? 'Equipamento'}
            </span>
            <span className="mt-0.5 block text-[12.5px] font-medium text-ink-muted">{formatDateTime(event.occurredAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 max-w-full">
            <InspectionStatusBadge status={event.status} />
          </div>
        </div>

        <div className="flex min-w-0 items-start gap-3">
          <div className="flex shrink-0 flex-col items-center gap-1">
            <ScoreRing score={event.riskScore} size={compact ? 54 : 60} />
            <span className="text-center text-[9px] font-bold uppercase tracking-[0.1em] text-ink-soft">Score</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone={CLASSIFICATION_TONE[event.classification]}>
                {classificationLabel(event.classification)}
              </Chip>
              {event.needsHumanReview && <Chip tone="red">Revisão humana</Chip>}
              {event.criticalFailuresCount > 0 && (
                <Chip tone="red">Falha crítica: {event.criticalFailuresCount}</Chip>
              )}
            </div>
            <span className="mt-1 inline-flex items-center gap-1 text-[12px] font-bold text-brand-dark">
              Abrir vistoria <Icon name="chevron_right" className="text-[16px] transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
        </div>
      </div>
    </Link>
  )
}
