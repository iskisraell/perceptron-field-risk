/**
 * contribution-heatmap.tsx — mapa de contribuição (estilo GitHub) de vistorias.
 *
 * Colunas = semanas, linhas = dias da semana (7), célula = um dia. A intensidade
 * 0–4 reflete APENAS a contagem de eventos crus por dia (mesma chave local de
 * `startOfDay` usada pelo calendário mensal). Não recalcula score, classificação
 * ou status — o backend é o guardião; aqui só indexamos e formatamos.
 */
import { useMemo } from 'react'
import { type CalendarEvent } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { Card } from '../ui/Card'

/** Mesma chave de dia local do `CalendarGrid`/`AgendaList` (fuso do browser). */
function startOfDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const CELL_PX = 13
const GAP_PX = 3
const GUTTER_PX = 30

/**
 * Escala verde/sucesso do tema (níveis 0–4). Opacidade crescente sobre
 * `--color-success` mantém a progressão visível nos temas claro e escuro; a
 * célula vazia é neutra.
 */
const LEVEL_CLASS = [
  'bg-line/45',
  'bg-success/25',
  'bg-success/45',
  'bg-success/70',
  'bg-success',
] as const

function intensityFor(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0
  if (count === 1) return 1
  if (count <= 3) return 2
  if (count <= 6) return 3
  return 4
}

interface HeatCell {
  key: string
  date: string
  inWindow: boolean
  count: number
  intensity: 0 | 1 | 2 | 3 | 4
}

/**
 * Monta o grid de semanas (colunas) por dia da semana (linhas). Dias fora da
 * janela (`from`–`to`) entram como preenchimento invisível para preservar o
 * alinhamento; o rótulo de mês aparece na semana que contém o dia 1º.
 */
function buildWeeks(
  from: Date,
  to: Date,
  counts: Map<string, number>,
): { weeks: HeatCell[][]; monthLabels: Array<string | null> } {
  const gridStart = new Date(from)
  gridStart.setDate(gridStart.getDate() - gridStart.getDay())
  const gridEnd = new Date(to)
  gridEnd.setDate(gridEnd.getDate() + (6 - gridEnd.getDay()))

  const weeks: HeatCell[][] = []
  let current: HeatCell[] = []
  const cursor = new Date(gridStart)
  while (cursor <= gridEnd) {
    const date = startOfDay(cursor)
    const inWindow = cursor >= from && cursor <= to
    const count = inWindow ? (counts.get(date) ?? 0) : 0
    current.push({ key: date, date, inWindow, count, intensity: intensityFor(count) })
    if (cursor.getDay() === 6) {
      weeks.push(current)
      current = []
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  if (current.length > 0) weeks.push(current)

  const monthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short' })
  const monthLabels = weeks.map((week) => {
    const firstOfMonth = week.find((cell) => cell.inWindow && cell.date.endsWith('-01'))
    return firstOfMonth ? monthFormatter.format(new Date(`${firstOfMonth.date}T12:00:00`)) : null
  })

  return { weeks, monthLabels }
}

const PERIOD_FORMATTER = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric' })

export function ContributionHeatmap({
  events,
  from,
  to,
  onSelectDay,
}: {
  events: CalendarEvent[]
  /** Início da janela (ISO). */
  from: string
  /** Fim da janela (ISO). */
  to: string
  /** Clique em um dia com vistorias — navega para o mês/dia no modo Mensal. */
  onSelectDay: (date: string) => void
}) {
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const event of events) {
      const key = startOfDay(new Date(event.occurredAt))
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }, [events])

  const { weeks, monthLabels } = useMemo(
    () => buildWeeks(new Date(from), new Date(to), counts),
    [from, to, counts],
  )

  const columns = `${GUTTER_PX}px repeat(${weeks.length}, ${CELL_PX}px)`
  const periodLabel = `${PERIOD_FORMATTER.format(new Date(from))} – ${PERIOD_FORMATTER.format(new Date(to))}`
  const totalLabel = `${events.length} ${events.length === 1 ? 'vistoria' : 'vistorias'} no período`

  return (
    <Card className="min-w-0 overflow-hidden shadow-card">
      <div className="border-b border-line px-4 py-4 sm:px-5 sm:py-5 xl:px-7">
        <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-brand">Mapa de vistorias</span>
        <h2 className="m-0 mt-1 text-[20px] font-extrabold tracking-tight text-ink">Vistorias por dia</h2>
        <p className="m-0 mt-1 text-[13px] text-ink-muted">
          {periodLabel} · {totalLabel}
        </p>
      </div>

      <div className="min-w-0 p-4 sm:p-5 xl:p-7">
        <div className="overflow-x-auto pb-1">
          <div className="inline-block min-w-max">
            <div className="grid leading-none" style={{ gridTemplateColumns: columns, columnGap: GAP_PX }}>
              <span aria-hidden="true" />
              {monthLabels.map((label, index) => (
                <span
                  key={`month-${index}`}
                  className="overflow-visible whitespace-nowrap pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-soft"
                >
                  {label ?? ''}
                </span>
              ))}
            </div>

            <div role="grid" aria-label={`Mapa de vistorias de ${periodLabel}`}>
              {WEEKDAYS.map((weekday, rowIndex) => (
                <div
                  key={weekday}
                  role="row"
                  className="grid items-center"
                  style={{ gridTemplateColumns: columns, columnGap: GAP_PX, marginTop: rowIndex === 0 ? 0 : GAP_PX }}
                >
                  <span role="rowheader" className="pr-1.5 text-right text-[10px] font-semibold leading-none text-ink-soft">
                    {weekday}
                  </span>
                  {weeks.map((week, weekIndex) => {
                    const cell = week[rowIndex]
                    if (!cell) return <span key={`empty-${weekIndex}`} aria-hidden="true" />
                    if (!cell.inWindow) {
                      return <span key={`out-${weekIndex}`} role="gridcell" aria-hidden="true" className="block size-[13px]" />
                    }
                    const label = `${formatDate(cell.date)}, ${cell.count} ${cell.count === 1 ? 'vistoria' : 'vistorias'}`
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        role="gridcell"
                        tabIndex={cell.count > 0 ? 0 : -1}
                        onClick={() => cell.count > 0 && onSelectDay(cell.date)}
                        title={`${formatDate(cell.date)} · ${cell.count} ${cell.count === 1 ? 'vistoria' : 'vistorias'}`}
                        aria-label={label}
                        className={`block size-[13px] rounded-[3px] p-0 ${LEVEL_CLASS[cell.intensity]} ${
                          cell.count > 0
                            ? 'cursor-pointer hover:ring-2 hover:ring-brand focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand'
                            : 'cursor-default'
                        }`}
                      />
                    )
                  })}
                </div>
              ))}
            </div>

            <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-ink-muted">
              <span>Menos</span>
              {LEVEL_CLASS.slice(1).map((className, index) => (
                <span key={`legend-${index}`} aria-hidden="true" className={`inline-block size-[11px] rounded-[3px] ${className}`} />
              ))}
              <span>Mais</span>
            </div>
          </div>
        </div>
      </div>
    </Card>
  )
}
