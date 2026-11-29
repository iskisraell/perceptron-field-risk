/**
 * divergence-list.tsx — chips dos motivos que trouxeram a vistoria à revisão (C7).
 *
 * Consome apenas `TriggerDef` (derivado em `triggers.ts` de fatos do contrato).
 * UI-only: os rótulos acentuados são responsabilidade da interface. A mesma
 * causa factual pode entrar por mais de um fato (confidence/evidence_flags/
 * checklist); deduplica por `code` na apresentação (first-wins, ordem estável).
 */

import type { TriggerDef, TriggerTone } from './triggers'
import { Chip, type ChipTone } from '../ui/Chip'

const TONE_CHIP: Record<TriggerTone, ChipTone> = {
  warn: 'amber',
  danger: 'red',
  neutral: 'neutral',
}

export interface DivergenceListProps {
  triggers: TriggerDef[]
}

export function DivergenceList({ triggers }: DivergenceListProps) {
  const seen = new Set<string>()
  const unique = triggers.filter((t) => {
    if (seen.has(t.code)) return false
    seen.add(t.code)
    return true
  })
  if (unique.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Motivos da revisão">
      {unique.map((t) => (
        <li key={t.code}>
          <Chip tone={TONE_CHIP[t.tone]}>{t.label}</Chip>
        </li>
      ))}
    </ul>
  )
}
