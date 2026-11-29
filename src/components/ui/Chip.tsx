/**
 * Chip.tsx — rótulo de estado (pill) do design system Sompo.
 * Tons: red (crítico/risco), amber (atenção), green (ok), neutral.
 */
import { type ReactNode } from 'react'

export type ChipTone = 'red' | 'amber' | 'green' | 'neutral' | 'brand'

const TONES: Record<ChipTone, string> = {
  red: 'bg-danger-soft text-danger-dark',
  amber: 'bg-warning-soft text-warning-dark',
  green: 'bg-success-soft text-success-dark',
  neutral: 'bg-surface-subtle text-ink-muted border border-line',
  brand: 'bg-brand-soft text-brand-dark',
}

export function Chip({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: ChipTone
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={`inline-flex min-h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-bold ${TONES[tone]} ${className}`}
    >
      {children}
    </span>
  )
}
