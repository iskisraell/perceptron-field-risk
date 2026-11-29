/**
 * PageHeader.tsx — cabeçalho padrão de página: eyebrow (vermelho + traço),
 * título, meta e ações à direita.
 */
import { type ReactNode } from 'react'

export function PageHeader({
  eyebrow,
  title,
  meta,
  actions,
}: {
  eyebrow?: string
  title: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-3 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-brand">
            <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-brand-site" />
            {eyebrow}
          </p>
        )}
        <h1 className="mb-2 text-[clamp(30px,4.5vw,44px)] font-extrabold leading-[1.05] tracking-tight text-ink">
          {title}
        </h1>
        {meta && <p className="m-0 text-[15px] text-ink-muted">{meta}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2.5">{actions}</div>}
    </div>
  )
}
