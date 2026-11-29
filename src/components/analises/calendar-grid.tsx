/**
 * calendar-grid.tsx — calendário mensal de análises.
 *
 * O calendário é o índice de eventos por `occurredAt`. Ele apenas organiza os
 * dados recebidos da API; score, classificação e status continuam sendo fatos
 * do backend e são formatados pelos componentes compartilhados.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { type CalendarEvent } from '../../lib/api'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { EventCard } from './event-card'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

export interface CalendarView {
  year: number
  month: number
}

function startOfDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function CalendarGrid({
  events,
  view,
  onViewChange,
  equipmentNames = {},
  initialSelectedDate,
}: {
  events: CalendarEvent[]
  view: CalendarView
  onViewChange: (view: CalendarView) => void
  equipmentNames?: Record<string, string>
  /** Dia (YYYY-MM-DD) a selecionar na montagem — ex.: clique no mapa de vistorias. */
  initialSelectedDate?: string
}) {
  const today = useMemo(() => new Date(), [])
  const [selected, setSelected] = useState<string>(initialSelectedDate ?? startOfDay(today))
  const previousSelected = useRef(selected)

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const event of events) {
      const key = startOfDay(new Date(event.occurredAt))
      const dayEvents = map.get(key) ?? []
      dayEvents.push(event)
      map.set(key, dayEvents)
    }
    for (const dayEvents of map.values()) {
      dayEvents.sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime())
    }
    return map
  }, [events])

  const cells = useMemo(() => {
    const first = new Date(view.year, view.month, 1)
    const startWeekday = first.getDay()
    const daysInMonth = new Date(view.year, view.month + 1, 0).getDate()
    const out: Array<{ key: string; date: string; day: number; inMonth: boolean }> = []

    for (let i = 0; i < startWeekday; i++) {
      const date = new Date(view.year, view.month, i - startWeekday + 1)
      out.push({ key: `prev-${i}`, date: startOfDay(date), day: date.getDate(), inMonth: false })
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(view.year, view.month, day)
      out.push({ key: `cur-${day}`, date: startOfDay(date), day, inMonth: true })
    }

    const totalCells = Math.ceil(out.length / 7) * 7
    for (let i = out.length; i < totalCells; i++) {
      const date = new Date(view.year, view.month, daysInMonth + i - out.length + 1)
      out.push({ key: `next-${i}`, date: startOfDay(date), day: date.getDate(), inMonth: false })
    }
    return out
  }, [view])

  useEffect(() => {
    if (previousSelected.current !== selected) {
      previousSelected.current = selected
      return
    }

    const selectedDate = new Date(`${selected}T12:00:00`)
    const isSelectedInView = selectedDate.getFullYear() === view.year && selectedDate.getMonth() === view.month
    if (isSelectedInView && (byDay.size === 0 || byDay.has(selected))) return

    const firstDayWithEvent = cells.find((cell) => cell.inMonth && byDay.has(cell.date))
    setSelected(firstDayWithEvent?.date ?? startOfDay(new Date(view.year, view.month, 1)))
  }, [byDay, cells, selected, view])

  const prevMonth = () => {
    const date = new Date(view.year, view.month - 1, 1)
    onViewChange({ year: date.getFullYear(), month: date.getMonth() })
  }

  const nextMonth = () => {
    const date = new Date(view.year, view.month + 1, 1)
    onViewChange({ year: date.getFullYear(), month: date.getMonth() })
  }

  const goToToday = () => {
    onViewChange({ year: today.getFullYear(), month: today.getMonth() })
    setSelected(startOfDay(today))
  }

  const selectedEvents = byDay.get(selected) ?? []
  const todayKey = startOfDay(today)
  const [, selectedMonth, selectedDay] = selected.split('-').map(Number)
  const selectedDayLabel = `${selectedDay} de ${MONTHS[selectedMonth - 1]}`

  return (
    <Card className="min-w-0 overflow-hidden shadow-card">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line px-4 py-4 sm:px-5 sm:py-5 xl:px-7">
        <div>
          <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-brand">Mês em foco</span>
          <h2 className="m-0 mt-1 text-[20px] font-extrabold tracking-tight text-ink">
            {MONTHS[view.month]} {view.year}
          </h2>
          <p className="m-0 mt-1 text-[13px] text-ink-muted">
            {events.length} {events.length === 1 ? 'vistoria registrada' : 'vistorias registradas'} neste mês
          </p>
        </div>
        <div className="flex items-center gap-1.5" aria-label="Navegar pelo calendário">
          <Button variant="outline" size="sm" onClick={prevMonth} aria-label="Mês anterior" className="size-9 px-0">
            <Icon name="chevron_left" className="text-[18px]" />
          </Button>
          <Button variant="ghost" size="sm" onClick={goToToday}>Hoje</Button>
          <Button variant="outline" size="sm" onClick={nextMonth} aria-label="Próximo mês" className="size-9 px-0">
            <Icon name="chevron_right" className="text-[18px]" />
          </Button>
        </div>
      </div>

      <div className="grid min-w-0 xl:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.75fr)]">
        <div className="min-w-0 p-4 sm:p-5 xl:p-7">
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {WEEKDAYS.map((weekday) => (
              <div key={weekday} className="pb-1 text-center text-[10px] font-bold uppercase tracking-[0.14em] text-ink-soft sm:text-[11px]">
                {weekday}
              </div>
            ))}
            {cells.map((cell) => {
              const count = byDay.get(cell.date)?.length ?? 0
              const isSelected = cell.date === selected
              const isToday = cell.date === todayKey
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelected(cell.date)}
                  aria-label={`${cell.date}${count ? `, ${count} análise${count === 1 ? '' : 's'}` : ''}`}
                  aria-pressed={isSelected}
                  className={`flex min-h-[72px] flex-col items-start justify-between rounded-[11px] p-2 text-left text-[13px] font-bold transition sm:min-h-[82px] sm:p-2.5 ${
                    !cell.inMonth ? 'text-ink-soft opacity-45' : 'text-ink'
                  } ${
                    isSelected
                      ? 'bg-brand-site text-white shadow-sm'
                      : isToday
                        ? 'border border-brand bg-brand-soft text-brand'
                        : 'border border-transparent bg-surface-subtle/55 hover:border-line-strong hover:bg-surface'
                  }`}
                >
                  <span>{cell.day}</span>
                  {count > 0 && (
                    <span className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-[10px] leading-5 ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-brand-soft text-brand-dark'
                    }`}>
                      {count} {count === 1 ? 'vistoria' : 'vistorias'}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <p className="m-0 mt-4 border-t border-line pt-3 text-[12px] text-ink-muted">
            Selecione um dia para consultar as vistorias e abrir cada análise.
          </p>
        </div>

        <aside className="min-w-0 border-t border-line bg-surface-subtle/45 p-4 sm:p-5 xl:border-l xl:border-t-0 xl:p-7">
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-brand">Vistorias do dia</span>
              <h3 className="m-0 mt-1 break-words text-[18px] font-extrabold tracking-tight text-ink">{selectedDayLabel}</h3>
              <p className="m-0 mt-1 text-[13px] text-ink-muted">
                {selectedEvents.length} {selectedEvents.length === 1 ? 'vistoria encontrada' : 'vistorias encontradas'}
              </p>
            </div>
            <Button to="/history" variant="ghost" size="sm" className="shrink-0 px-2">
              <Icon name="history" className="text-[17px]" />
              Histórico
            </Button>
          </div>

          <div className="mt-5">
            {selectedEvents.length === 0 ? (
              <div className="rounded-[13px] border border-dashed border-line-strong bg-surface px-4 py-10 text-center">
                <Icon name="event_upcoming" className="text-[28px] text-ink-soft" />
                <p className="m-0 mt-2 text-[14px] font-semibold text-ink-muted">Nenhuma vistoria nesta data.</p>
                <p className="m-0 mt-1 text-[12px] text-ink-soft">Escolha outro dia com marcador no calendário.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {selectedEvents.map((event) => (
                  <EventCard key={event.inspectionId} event={event} equipmentName={equipmentNames[event.equipmentId]} compact />
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </Card>
  )
}
