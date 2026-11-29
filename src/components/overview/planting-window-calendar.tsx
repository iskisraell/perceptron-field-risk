/**
 * planting-window-calendar.tsx — grade de mês compartilhada pra visualizar a
 * janela de plantio indicada (ZARC/MAPA): cada dia marca, com ícone, se cai
 * dentro do decêndio indicado ou não. O ZARC é cíclico por decêndio (1–36,
 * sem virar ano em nenhuma janela do fixture), então a mesma regra vale pra
 * qualquer ano exibido — só muda o dia da semana em que a data cai.
 * Usada tanto no bloco de calendário do Dashboard quanto no card "Cultura e
 * safra" da Investigação de Risco, pra manter a mesma leitura visual nos dois.
 *
 * Os dias são clicáveis (o produtor pode conferir um dia específico) e,
 * quando `onPrevMonth`/`onNextMonth` são passados, o próprio calendário ganha
 * setas de navegação — filtrar direto no calendário, sem depender só dos
 * seletores de período/ano ao lado.
 */
import { useMemo, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { PlantingWindowState } from './use-planting-window'

export const PLANTING_WEEKDAY_SHORT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
export const PLANTING_MONTH_NAME = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

export function decendioOf(day: number, month: number): number {
  const part = day <= 10 ? 0 : day <= 20 ? 1 : 2
  return month * 3 + part + 1
}

interface MonthCell {
  day: number
  inWindow: boolean
  isToday: boolean
  /** Dia com risco climático previsto (chuva/vento) — tema independente do de
   * plantio: um dia pode ser bom pra plantio E ter risco de chuva na semana. */
  isRisk: boolean
}

/** "YYYY-MM-DD" sem depender de fuso, pra bater com as datas de previsão que já vêm nesse formato. */
function isoDateOf(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function buildMonthWeeks(year: number, month: number, windowStartDec: number, windowEndDec: number, today: Date, riskDates?: Set<string>): (MonthCell | null)[][] {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const cells: (MonthCell | null)[] = Array.from({ length: firstWeekday }, () => null)
  for (let day = 1; day <= daysInMonth; day++) {
    const dec = decendioOf(day, month)
    cells.push({
      day,
      inWindow: dec >= windowStartDec && dec <= windowEndDec,
      isToday: year === today.getUTCFullYear() && month === today.getUTCMonth() && day === today.getUTCDate(),
      isRisk: riskDates?.has(isoDateOf(year, month, day)) ?? false,
    })
  }
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: (MonthCell | null)[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

export function PlantingMonthGrid({
  year,
  month,
  windowStartDec,
  windowEndDec,
  today,
  compact = false,
  className = '',
  selectedDay = null,
  onSelectDay,
  onPrevMonth,
  onNextMonth,
  riskDates,
}: {
  year: number
  month: number
  windowStartDec: number
  windowEndDec: number
  today: Date
  /** Card menor (ex.: dentro de outro card já denso) — texto e células mais enxutos. */
  compact?: boolean
  className?: string
  /** Dia selecionado nesse mês (destaque visual), se houver. */
  selectedDay?: number | null
  /** Clique num dia — o card fica interativo em vez de só leitura. */
  onSelectDay?: (day: number) => void
  /** Presentes juntos, ligam as setas de navegação no cabeçalho do calendário. */
  onPrevMonth?: () => void
  onNextMonth?: () => void
  /** Datas ("YYYY-MM-DD") com risco climático previsto — marca um segundo tema no dia, cruzado com o de plantio. */
  riskDates?: Set<string>
}) {
  const weeks = useMemo(() => buildMonthWeeks(year, month, windowStartDec, windowEndDec, today, riskDates), [year, month, windowStartDec, windowEndDec, today, riskDates])
  const showNav = Boolean(onPrevMonth && onNextMonth)

  return (
    <div className={`min-w-0 rounded-[12px] border border-line bg-surface-subtle ${compact ? 'p-3' : 'p-3.5'} ${className}`}>
      <div className={`mb-2 flex items-center ${showNav ? 'justify-between' : 'justify-center'}`}>
        {showNav && (
          <button type="button" onClick={onPrevMonth} aria-label="Mês anterior" className="grid size-6 shrink-0 place-items-center rounded-full text-ink-soft transition-colors hover:bg-surface hover:text-ink">
            <Icon name="chevron_left" className="text-[16px]" />
          </button>
        )}
        <p className={`m-0 text-center font-bold capitalize text-ink ${compact ? 'text-[12px]' : 'text-[13.5px]'}`}>{PLANTING_MONTH_NAME[month]} {year}</p>
        {showNav && (
          <button type="button" onClick={onNextMonth} aria-label="Próximo mês" className="grid size-6 shrink-0 place-items-center rounded-full text-ink-soft transition-colors hover:bg-surface hover:text-ink">
            <Icon name="chevron_right" className="text-[16px]" />
          </button>
        )}
      </div>
      <div className={`grid grid-cols-7 border-b border-line/70 ${compact ? 'gap-[3px] pb-1' : 'gap-[4px] pb-1.5'}`}>
        {PLANTING_WEEKDAY_SHORT.map((label, index) => (
          <span key={index} className={`text-center font-semibold uppercase tracking-[0.08em] text-ink-soft/60 ${compact ? 'text-[8px]' : 'text-[8.5px]'}`}>{label}</span>
        ))}
      </div>
      <div className={`grid grid-cols-7 ${compact ? 'gap-[3px] pt-1.5' : 'gap-[4px] pt-2'}`}>
        {weeks.flatMap((week, weekIndex) =>
          week.map((cell, dayIndex) => {
            if (!cell) return <span key={`${weekIndex}-${dayIndex}`} className="aspect-square" />
            const isSelected = selectedDay === cell.day
            const sharedClass = `relative flex aspect-square size-full flex-col items-center justify-center gap-[1px] rounded-[6px] font-bold leading-none transition-colors ${compact ? 'text-[10.5px]' : 'text-[11.5px]'} ${
              isSelected
                ? 'bg-brand-site text-white'
                : cell.inWindow
                  ? 'bg-success-soft text-success-dark'
                  : 'text-ink-soft'
            } ${cell.isToday && !isSelected ? 'ring-2 ring-inset ring-brand-site' : ''}`
            // Ícone só nos dias dentro da janela: repetir um "x" em toda célula
            // fora dela só faz ruído visual sem informar nada de novo. O
            // número já muted basta. O risco climático é um tema à parte —
            // marcador no canto, não muda a cor de fundo (que já é do plantio).
            const content = (
              <>
                <span>{cell.day}</span>
                {cell.inWindow && <Icon name="eco" className={`leading-none ${compact ? 'text-[9px]' : 'text-[10px]'}`} />}
                {cell.isRisk && (
                  <span className={`absolute -right-[2px] -top-[2px] rounded-full bg-warning-dark ring-2 ring-surface ${compact ? 'size-[7px]' : 'size-[8px]'}`} aria-label="Risco climático previsto" />
                )}
              </>
            )
            return onSelectDay ? (
              <button key={`${weekIndex}-${dayIndex}`} type="button" onClick={() => onSelectDay(cell.day)} className={`${sharedClass} cursor-pointer hover:opacity-80`}>
                {content}
              </button>
            ) : (
              <span key={`${weekIndex}-${dayIndex}`} className={sharedClass}>
                {content}
              </span>
            )
          }),
        )}
      </div>
    </div>
  )
}

export function PlantingWindowLegend({
  className = '',
  align = 'center',
  showRisk = false,
}: {
  className?: string
  /** Alinhamento horizontal da legenda — combina com o alinhamento do calendário
   * ao lado. Prop em vez de deixar o className sobrescrever `justify-center`:
   * duas classes de `justify-*` juntas disputam a mesma propriedade e o
   * resultado depende da ordem interna do Tailwind, não da ordem no atributo. */
  align?: 'start' | 'center'
  /** Adiciona a legenda do marcador de risco climático, quando o calendário recebe `riskDates`. */
  showRisk?: boolean
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] font-bold text-ink-soft ${align === 'start' ? 'justify-start' : 'justify-center'} ${className}`}>
      <span className="inline-flex items-center gap-1.5"><Icon name="eco" className="text-[14px] text-success-dark" /> Bom para plantio</span>
      <span className="inline-flex items-center gap-1.5"><Icon name="close" className="text-[14px] text-ink-soft/50" /> Fora da janela</span>
      {showRisk && (
        <span className="inline-flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-full bg-warning-dark" /> Risco climático previsto</span>
      )}
    </div>
  )
}

/**
 * Card "Plantio × risco climático" completo (eyebrow + título + mês atual +
 * legenda), no padrão único usado tanto na Visão Geral quanto na Investigação
 * de Risco — mudar o visual aqui muda nos dois lugares de uma vez, em vez de
 * cada tela desenhar o próprio calendário e os dois derivarem com o tempo.
 * Recebe `plantingWindow` já carregado (não busca sozinho) porque quem chama
 * às vezes precisa do mesmo dado pra mais alguma coisa (ex.: cruzar com selo
 * vencendo) e buscar de novo aqui duplicaria a chamada.
 */
export function PlantingRiskCalendarCard({
  plantingWindow,
  riskDates,
  className = '',
  year,
  month,
  onPrevMonth,
  onNextMonth,
  headerExtra,
  bare = false,
}: {
  plantingWindow: PlantingWindowState
  riskDates?: Set<string>
  className?: string
  /** Mês/ano controlados (navegação) — sem eles, mostra sempre o mês atual, sem setas. */
  year?: number
  month?: number
  onPrevMonth?: () => void
  onNextMonth?: () => void
  /** Filtro extra (ex.: seletor de ano) renderizado entre o título e o calendário. */
  headerExtra?: ReactNode
  /** Sem o Card próprio (borda/sombra) — pra encaixar dentro de um Card maior,
   * ao lado de outro conteúdo, com um delimitador entre os dois em vez de dois
   * quadrados soltos lado a lado. */
  bare?: boolean
}) {
  const today = useMemo(() => new Date(), [])
  const viewYear = year ?? today.getUTCFullYear()
  const viewMonth = month ?? today.getUTCMonth()
  const Wrapper = bare ? 'div' : Card
  // `bare` é sempre o caso "lado a lado com outro conteúdo" (Mercado &
  // segmento) — alinhado à esquerda igual ao vizinho, com o filtro no canto
  // oposto do cabeçalho, não empurrado colado no topo do calendário.
  if (bare) {
    return (
      <Wrapper className={`w-full ${className}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Plantio × risco climático</p>
          {headerExtra && <div className="shrink-0">{headerExtra}</div>}
        </div>
        <h3 className="mx-auto m-0 mt-1.5 flex w-full max-w-[440px] items-center justify-center gap-1.5 text-[15px] font-medium tracking-tight text-ink">
          {plantingWindow.cropName} · {plantingWindow.windowLabel}
          <InfoTooltip text={`Fonte: ${plantingWindow.source}, safra ${plantingWindow.safra} · Portaria ${plantingWindow.portaria}.`} />
        </h3>
        <div className="mx-auto mt-4 w-full max-w-[440px]">
          <PlantingMonthGrid
            year={viewYear}
            month={viewMonth}
            windowStartDec={plantingWindow.windowStartDec}
            windowEndDec={plantingWindow.windowEndDec}
            today={today}
            riskDates={riskDates}
            onPrevMonth={onPrevMonth}
            onNextMonth={onNextMonth}
          />
        </div>
        <PlantingWindowLegend className="mt-3" showRisk={Boolean(riskDates?.size)} />
      </Wrapper>
    )
  }

  return (
    <Wrapper className={`relative mx-auto w-full max-w-[360px] p-5 text-center sm:p-6 ${className}`}>
      <div className="absolute right-4 top-4 sm:right-5 sm:top-5">
        <InfoTooltip align="right" text={`Fonte: ${plantingWindow.source}, safra ${plantingWindow.safra} · Portaria ${plantingWindow.portaria}.`} />
      </div>
      <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Plantio × risco climático</p>
      <h3 className="m-0 mt-1.5 text-[15px] font-medium tracking-tight text-ink">
        {plantingWindow.cropName} · {plantingWindow.windowLabel}
      </h3>
      {headerExtra && <div className="mt-2.5 flex items-center justify-center">{headerExtra}</div>}
      <div className="mx-auto mt-3 w-full max-w-[300px]">
        <PlantingMonthGrid
          year={viewYear}
          month={viewMonth}
          windowStartDec={plantingWindow.windowStartDec}
          windowEndDec={plantingWindow.windowEndDec}
          today={today}
          riskDates={riskDates}
          onPrevMonth={onPrevMonth}
          onNextMonth={onNextMonth}
        />
      </div>
      <PlantingWindowLegend className="mt-3" showRisk={Boolean(riskDates?.size)} />
    </Wrapper>
  )
}
