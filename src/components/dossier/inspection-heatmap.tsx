/**
 * inspection-heatmap.tsx — histórico do ativo em heatmap estilo GitHub (dossiê público).
 *
 * Grade de semanas (colunas) por dia da semana (linhas), cobrindo do primeiro
 * registro até hoje com no mínimo 12 meses. Cada célula com vistoria é colorida
 * pela classificação canônica da vistoria mais recente daquele dia (BAIXO →
 * CRITICO); dias sem vistoria ficam neutros. Quando há mais de uma vistoria no
 * mesmo dia, a mais recente define a cor e o tooltip informa a contagem.
 *
 * Dados SOMENTE de `DossierPublic.inspections` (sem chamada nova). O backend é o
 * guardião da classificação/score; aqui só indexamos e formatamos.
 */
import { useMemo } from 'react'
import { type Classification, type DossierPublic } from '../../lib/api'
import { classificationLabel, formatDate, formatScore } from '../../lib/format'
import { DOSSIER } from '../../lib/copy'

type Inspection = NonNullable<DossierPublic['inspections']>[number]

/** Mesma escala de estado da página (chips/score): verde menor risco, vermelho maior risco. */
const TONE_CLASS: Record<Classification, string> = {
  BAIXO: 'bg-success',
  MODERADO: 'bg-warning',
  ALTO: 'bg-danger',
  CRITICO: 'bg-danger-dark',
}

/** Dias sem vistoria: tom neutro do tema (mesmo vazio do mapa interno). */
const EMPTY_CLASS = 'bg-line/45'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const GAP_PX = 2
const GUTTER_PX = 28
const TARGET_PX = 680
const MIN_CELL_PX = 7
const MAX_CELL_PX = 12

/** Largura da célula que faz a janela caber em `TARGET_PX` quando possível. */
function cellSizeFor(weekCount: number): number {
  const raw = Math.floor((TARGET_PX - GUTTER_PX - weekCount * GAP_PX) / weekCount)
  return Math.max(MIN_CELL_PX, Math.min(MAX_CELL_PX, raw))
}

/** Chave local "YYYY-MM-DD" (fuso do browser), sem shift de UTC. */
function localKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Parte de data "YYYY-MM-DD" de qualquer valor ISO do contrato. */
function dayKeyOf(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

/** Data local a partir da chave "YYYY-MM-DD" (evita interpretação UTC). */
function parseKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}

interface HeatCell {
  key: string
  date: string
  inWindow: boolean
  count: number
  classification?: Classification
  score?: number
}

/**
 * Monta as semanas (colunas) por dia da semana (linhas), começando no domingo,
 * como o calendário de contribuições do GitHub. A vistoria mais recente do dia
 * (inspectações já vêm em ordem desc) define cor e score; `count` guarda o total.
 */
function buildWeeks(
  from: Date,
  to: Date,
  byDay: Map<string, { count: number; classification: Classification; score: number }>,
): { weeks: HeatCell[][]; monthLabels: Array<string | null> } {
  const gridStart = new Date(from)
  gridStart.setDate(gridStart.getDate() - gridStart.getDay())
  const gridEnd = new Date(to)
  gridEnd.setDate(gridEnd.getDate() + (6 - gridEnd.getDay()))

  const weeks: HeatCell[][] = []
  let current: HeatCell[] = []
  const cursor = new Date(gridStart)
  while (cursor <= gridEnd) {
    const key = localKey(cursor)
    const inWindow = cursor >= from && cursor <= to
    const entry = inWindow ? byDay.get(key) : undefined
    current.push({
      key,
      date: key,
      inWindow,
      count: entry?.count ?? 0,
      classification: entry?.classification,
      score: entry?.score,
    })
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

export function InspectionHeatmap({ inspections }: { inspections: Inspection[] }) {
  const byDay = useMemo(() => {
    const map = new Map<string, { count: number; classification: Classification; score: number }>()
    // Ordena desc para a vistoria mais recente do dia vencer; defensivo ao backend.
    const sorted = [...inspections].sort((a, b) => b.date.localeCompare(a.date))
    for (const inspection of sorted) {
      const key = dayKeyOf(inspection.date)
      if (!key) continue
      const existing = map.get(key)
      if (existing) existing.count += 1
      else map.set(key, { count: 1, classification: inspection.classification, score: inspection.riskScore })
    }
    return map
  }, [inspections])

  const { weeks, monthLabels } = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const keys = [...byDay.keys()].sort()
    if (keys.length === 0) return { weeks: [] as HeatCell[][], monthLabels: [] as Array<string | null> }

    const earliest = parseKey(keys[0])
    const latest = parseKey(keys[keys.length - 1])
    const oneYearAgo = new Date(today)
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1)

    const from = earliest < oneYearAgo ? earliest : oneYearAgo
    const to = latest > today ? latest : today
    return buildWeeks(from, to, byDay)
  }, [byDay])

  if (weeks.length === 0) return null

  const cell = cellSizeFor(weeks.length)
  const columns = `${GUTTER_PX}px repeat(${weeks.length}, ${cell}px)`

  return (
    <div className="mt-3.5">
      <div className="overflow-x-auto pb-1 print:overflow-visible">
        <div className="inline-block min-w-max">
          <div className="grid leading-none" style={{ gridTemplateColumns: columns, columnGap: GAP_PX }}>
            <span aria-hidden="true" />
            {monthLabels.map((label, index) => (
              <span
                key={`month-${index}`}
                className="overflow-visible whitespace-nowrap pb-1 text-[9px] font-bold uppercase tracking-[0.06em] text-ink-soft"
              >
                {label ?? ''}
              </span>
            ))}
          </div>

          <div role="grid" aria-label={DOSSIER.heatmapAria}>
            {WEEKDAYS.map((weekday, rowIndex) => (
              <div
                key={weekday}
                role="row"
                className="grid items-center"
                style={{ gridTemplateColumns: columns, columnGap: GAP_PX, marginTop: rowIndex === 0 ? 0 : GAP_PX }}
              >
                <span role="rowheader" className="pr-1.5 text-right text-[9px] font-semibold leading-none text-ink-soft">
                  {weekday}
                </span>
                {weeks.map((week, weekIndex) => {
                  const entry = week[rowIndex]
                  if (!entry) return <span key={`empty-${weekIndex}`} aria-hidden="true" />
                  const size = { width: cell, height: cell }
                  if (!entry.inWindow) {
                    return <span key={`out-${weekIndex}`} role="gridcell" aria-hidden="true" className="block" style={size} />
                  }
                  if (entry.count === 0 || !entry.classification) {
                    return (
                      <div
                        key={entry.key}
                        role="gridcell"
                        aria-hidden="true"
                        title={`${formatDate(entry.date)} · ${DOSSIER.heatmapSemVistoria}`}
                        className={`rounded-[3px] ${EMPTY_CLASS}`}
                        style={size}
                      />
                    )
                  }
                  const scoreLabel = entry.score != null ? `, score ${formatScore(entry.score)}` : ''
                  const countLabel = entry.count > 1 ? `, ${entry.count} vistorias` : ''
                  const label = `${formatDate(entry.date)}${scoreLabel}, ${classificationLabel(entry.classification)}${countLabel}`
                  return (
                    <div
                      key={entry.key}
                      role="gridcell"
                      aria-label={label}
                      title={label}
                      className={`rounded-[3px] ${TONE_CLASS[entry.classification]}`}
                      style={size}
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-[11px] text-ink-muted">
        <span>{DOSSIER.heatmapBaixo}</span>
        {(Object.keys(TONE_CLASS) as Classification[]).map((tone) => (
          <span key={tone} aria-hidden="true" className={`inline-block size-[11px] rounded-[3px] ${TONE_CLASS[tone]}`} />
        ))}
        <span>{DOSSIER.heatmapAlto}</span>
        <span aria-hidden="true" className="ml-2 inline-block size-[11px] rounded-[3px] bg-line/45" />
        <span>{DOSSIER.heatmapSemVistoria}</span>
      </div>
    </div>
  )
}
