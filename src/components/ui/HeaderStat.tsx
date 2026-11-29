/**
 * HeaderStat.tsx — campo de dado no molde do `StickyKpiHeader`: rótulo pequeno
 * em cima, ícone + valor embaixo, com um sub-rótulo colorido opcional (ex.:
 * "Moderado" embaixo de um score de risco). Mesmo padrão visual usado no
 * resumo da cadeia de risco (Localização/Cultura/Janela/Risco operacional) —
 * compartilhado pra qualquer outro bloco que precise apresentar dado no mesmo
 * formato, sem reinventar o card a cada vez.
 */
import { Icon } from './Icon'
import { InfoTooltip } from './InfoTooltip'

export function HeaderStat({
  label,
  icon,
  value,
  sub,
  tone = 'text-ink',
  info,
  // 'metric' = valor numérico (o dado central do campo, ex.: risco operacional)
  // — ícone e número grandes, como nos KPIs do topo. 'text' = valor descritivo
  // (localização, cultura, data) — fica no tamanho de texto normal, só o rótulo
  // acima é que segue pequeno igual aos demais campos.
  variant = 'text',
  // 'start' (padrão) — campo de dado numa linha, alinhado à esquerda, como no
  // resumo da cadeia de risco. 'center' — cada campo vira um "big number"
  // centralizado, pra quando a linha inteira é só números (ex.: só 2 métricas
  // lado a lado), sem se misturar num bloco só de texto corrido.
  align = 'start',
}: {
  label: string
  icon: string
  value: string
  sub?: string
  tone?: string
  info?: string
  variant?: 'metric' | 'text'
  align?: 'start' | 'center'
}) {
  const centered = align === 'center'
  return (
    <div className={`flex shrink-0 flex-col gap-1 sm:px-4 sm:first:pl-0 ${centered ? 'items-center text-center' : 'items-start text-left'}`}>
      <span className={`flex items-center gap-1 text-[9.5px] font-bold uppercase leading-tight tracking-[0.06em] text-ink-soft ${centered ? 'justify-center' : 'justify-start'}`}>
        <span className="truncate">{label}</span>
        {info && <InfoTooltip text={info} size="sm" />}
      </span>
      <span className={`flex items-baseline gap-1.5 ${centered ? 'justify-center' : 'justify-start'}`}>
        <Icon name={icon} className={`shrink-0 ${variant === 'metric' ? 'text-[19px]' : 'text-[14px]'} ${tone}`} />
        <span className={`truncate leading-none tabular-nums ${variant === 'metric' ? 'text-[21px] font-extrabold' : 'text-[14px] font-bold'} ${tone}`}>
          {value}
        </span>
      </span>
      {sub && <span className={`text-[10px] font-bold leading-none ${tone}`}>{sub}</span>}
    </div>
  )
}
