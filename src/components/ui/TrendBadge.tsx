/**
 * TrendBadge.tsx — tendência do score de risco (↓ Melhorando · ↑ Piorando ·
 * → Estável · — Insuficiente).
 */
import type { Trend } from '../../lib/api'
import { trendLabel } from '../../lib/format'
import { Icon } from './Icon'

const TONES: Record<Trend, string> = {
  MELHORANDO: 'text-success-dark',
  PIORANDO: 'text-danger-dark',
  ESTAVEL: 'text-warning-dark',
  INSUFICIENTE: 'text-ink-muted',
}

const ICONS: Record<Trend, 'trending_up' | 'trending_down' | 'trending_flat' | 'remove'> = {
  MELHORANDO: 'trending_down',
  PIORANDO: 'trending_up',
  ESTAVEL: 'trending_flat',
  INSUFICIENTE: 'remove',
}

export function TrendBadge({ trend }: { trend: Trend }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12.5px] font-bold ${TONES[trend]}`}>
      <Icon name={ICONS[trend]} className="text-[17px]" />
      <span>{trendLabel(trend)}</span>
    </span>
  )
}
