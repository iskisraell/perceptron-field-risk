/**
 * Input.tsx — campos de formulário (input, select, label de campo).
 * Padrão: raio 10px, borda neutra, foco com anel vermelho da marca.
 */
import { type ComponentProps, type ReactNode } from 'react'
export { Select } from './Select'
export type { SelectProps } from './Select'

const controlCls =
  'w-full min-h-11 rounded-[10px] border border-line-strong bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-soft transition focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand-soft disabled:opacity-50'

export function Input({ className = '', ...rest }: ComponentProps<'input'>) {
  return <input className={`${controlCls} ${className}`} {...rest} />
}

export function FieldLabel({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-[12.5px] font-bold text-ink-muted">
      <span>{label}</span>
      {children}
    </label>
  )
}
