/**
 * agenda-list.tsx — agenda mensal para telas pequenas.
 *
 * Em vez de tentar reduzir o calendário desktop até ele ficar ilegível, o
 * mobile apresenta o mesmo período como uma lista vertical navegável por mês.
 */
import { useMemo } from 'react'
import { type CalendarEvent } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import type { CalendarView } from './calendar-grid'
import { EventCard } from './event-card'

function startOfDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

export function AgendaList({
  events,
  equipmentNames = {},
  view,
  onViewChange,
}: {
  events: CalendarEvent[]
  equipmentNames?: Record<string, string>
  view: CalendarView
  onViewChange: (view: CalendarView) => void
}) {
  const groups = useMemo(() => {
    const sorted = [...events].sort(
      (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    )
    const map = new Map<string, CalendarEvent[]>()
    for (const event of sorted) {
      const key = startOfDay(new Date(event.occurredAt))
      const dayEvents = map.get(key) ?? []
      dayEvents.push(event)
      map.set(key, dayEvents)
    }
    return [...map.entries()]
  }, [events])

  const shiftMonth = (offset: number) => {
    const date = new Date(view.year, view.month + offset, 1)
    onViewChange({ year: date.getFullYear(), month: date.getMonth() })
  }

  const goToToday = () => {
    const today = new Date()
    onViewChange({ year: today.getFullYear(), month: today.getMonth() })
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="rounded-[16px] border border-line bg-surface p-4 shadow-card">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-brand">Agenda do mês</span>
            <h2 className="m-0 mt-1 text-[20px] font-extrabold tracking-tight text-ink">
              {MONTHS[view.month]} {view.year}
            </h2>
            <p className="m-0 mt-1 text-[13px] text-ink-muted">
              {events.length} {events.length === 1 ? 'vistoria registrada' : 'vistorias registradas'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => shiftMonth(-1)} aria-label="Mês anterior" className="size-9 px-0">
              <Icon name="chevron_left" className="text-[18px]" />
            </Button>
            <Button variant="ghost" size="sm" onClick={goToToday} className="px-2.5">Hoje</Button>
            <Button variant="outline" size="sm" onClick={() => shiftMonth(1)} aria-label="Próximo mês" className="size-9 px-0">
              <Icon name="chevron_right" className="text-[18px]" />
            </Button>
          </div>
        </div>

        <div className="mt-4 border-t border-line pt-4">
          {groups.length === 0 ? (
            <div className="rounded-[13px] border border-dashed border-line-strong bg-surface-subtle px-4 py-9 text-center">
              <Icon name="event_upcoming" className="text-[28px] text-ink-soft" />
              <p className="m-0 mt-2 text-[14px] font-semibold text-ink-muted">Nenhuma vistoria neste mês.</p>
              <p className="m-0 mt-1 text-[12px] text-ink-soft">Navegue para outro mês para consultar o histórico.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {groups.map(([day, list]) => (
                <section key={day} className="flex min-w-0 flex-col gap-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <strong className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                      {formatDate(day)}
                    </strong>
                    <span className="text-[12px] font-semibold text-ink-soft">
                      {list.length} {list.length === 1 ? 'vistoria' : 'vistorias'}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-2.5">
                    {list.map((event) => (
                      <EventCard key={event.inspectionId} event={event} equipmentName={equipmentNames[event.equipmentId]} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
