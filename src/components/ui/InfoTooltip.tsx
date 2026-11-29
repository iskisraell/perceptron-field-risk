/**
 * InfoTooltip.tsx — ícone "i" com explicação sob demanda.
 *
 * Card resumido não cabe explicação de onde o número vem; em vez de forçar
 * legenda sempre visível (que polui o card), a legenda mora aqui, atrás de um
 * ícone `info` que abre no hover/foco. `title` nativo cobriria o mesmo caso,
 * mas sem controle de estilo/posição e some em telas touch — este componente
 * funciona com mouse e com teclado (foco no botão).
 */
/**
 * `align` decide de que lado a bolha abre: 'center' (padrão, para ícones no
 * meio de uma linha) ou 'right' (ícone perto da borda direita do card — abrir
 * centralizado nesse caso estoura a tela/corta a explicação).
 */
/** `size` — 'md' (padrão, no meio de uma linha de texto) ou 'sm' (cantinho de
 * um card, onde o ícone precisa ocupar o mínimo de espaço possível). */
export function InfoTooltip({
  text,
  className = '',
  align = 'center',
  size = 'md',
}: {
  text: string
  className?: string
  align?: 'center' | 'right'
  size?: 'sm' | 'md'
}) {
  const positionClass = align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'
  const boxClass = size === 'sm' ? 'size-3.5' : 'size-4'
  const glyphClass = size === 'sm' ? 'text-[12px]' : 'text-[15px]'
  return (
    <span className={`group/tip relative inline-flex shrink-0 normal-case ${className}`}>
      <button
        type="button"
        aria-label={`Sobre este dado: ${text}`}
        className={`grid ${boxClass} shrink-0 place-items-center self-center rounded-full text-ink-soft/70 outline-none transition-colors hover:text-ink focus-visible:text-ink`}
      >
        <span aria-hidden="true" className={`material-symbols-outlined block select-none leading-none ${glyphClass}`}>
          info
        </span>
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute top-full z-50 mt-2 w-max max-w-[min(220px,calc(100vw-24px))] rounded-[8px] bg-ink px-2.5 py-1.5 text-[11px] font-semibold normal-case leading-snug tracking-normal text-surface opacity-0 shadow-card transition-opacity duration-150 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100 ${positionClass}`}
      >
        {text}
      </span>
    </span>
  )
}
