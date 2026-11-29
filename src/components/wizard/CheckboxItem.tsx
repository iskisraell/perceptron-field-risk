/**
 * CheckboxItem.tsx — card de toque grande (≥48px) do checklist binário (spec §2.2).
 * Controle explícito Sim/Não (não é um checkbox mudo). Itens críticos exibem
 * micro-copy "Falha aqui exige revisão de um especialista."
 */

import type { ChecklistItemDef } from '../../lib/offline/checklist'
import { Chip } from '../ui/Chip'

interface Props {
  item: ChecklistItemDef
  value: boolean | null
  onChange: (itemCode: string, passed: boolean) => void
}

export function CheckboxItem({ item, value, onChange }: Props) {
  const pending = value == null
  return (
    <div className={`rounded-[15px] border bg-surface p-3.5 ${pending ? 'border-brand' : 'border-line'}`}>
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-base font-bold text-ink">{item.label}</span>
        {item.isCriticalFailure && <Chip tone="red">Falha crítica</Chip>}
      </div>
      {item.isCriticalFailure && (
        <p className="mt-1.5 text-[13px] text-danger">Falha aqui exige revisão de um especialista.</p>
      )}
      {pending && <p className="mt-1 text-[12.5px] text-brand">Responda para continuar</p>}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          className={`min-h-12 rounded-[10px] border font-bold transition ${
            value === true
              ? 'border-success bg-success-soft text-success'
              : 'border-line text-ink hover:bg-surface-subtle'
          }`}
          onClick={() => onChange(item.itemCode, true)}
          aria-pressed={value === true}
        >
          Sim
        </button>
        <button
          type="button"
          className={`min-h-12 rounded-[10px] border font-bold transition ${
            value === false
              ? 'border-danger bg-danger-soft text-danger'
              : 'border-line text-ink hover:bg-surface-subtle'
          }`}
          onClick={() => onChange(item.itemCode, false)}
          aria-pressed={value === false}
        >
          Não
        </button>
      </div>
    </div>
  )
}
