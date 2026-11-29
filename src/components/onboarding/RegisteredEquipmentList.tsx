/**
 * RegisteredEquipmentList.tsx — lista dos equipamentos já cadastrados na fazenda do passo.
 *
 * Cada linha tem "Editar" enquanto o ativo ainda não tem vistoria
 * (`NEEDS_INITIAL_INSPECTION`); depois disso a identificação é prova e fica travada.
 */
import { ONBOARDING_EQUIP as T } from '../../lib/copy'
import type { Equipment } from '../../lib/api'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'

interface Props {
  items: Equipment[]
  loading: boolean
  editingId: string | null
  onEdit: (item: Equipment) => void
}

function details(item: Equipment): string {
  const parts = [
    item.type,
    `${item.make} ${item.model}`,
    `Série ${item.serialNumber}`,
    item.fabricationYear != null ? String(item.fabricationYear) : null,
    item.totalOperatingHours != null ? `${item.totalOperatingHours.toLocaleString('pt-BR')} h` : null,
  ]
  return parts.filter(Boolean).join(' · ')
}

export function RegisteredEquipmentList({ items, loading, editingId, onEdit }: Props) {
  if (loading || items.length === 0) return null

  return (
    <section className="mt-8" aria-label={T.listaTitulo}>
      <h2 className="m-0 mb-3 text-[15.5px] font-extrabold text-ink">
        {T.listaTitulo} <span className="font-bold text-ink-soft">({items.length})</span>
      </h2>
      <Card className="max-h-[360px] overflow-y-auto p-0">
        <ul className="m-0 list-none p-0">
          {items.map((item) => {
            const editable = item.status === 'NEEDS_INITIAL_INSPECTION'
            const active = editingId === item.id
            return (
              <li
                key={item.id}
                className={`flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 ${active ? 'bg-brand-soft/50' : ''}`}
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-brand-soft text-brand">
                  <Icon name="agriculture" className="text-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-[14.5px] font-extrabold text-ink">{item.name}</strong>
                  <span className="block truncate text-[12.5px] text-ink-muted">{details(item)}</span>
                </span>
                {editable ? (
                  <Button size="sm" variant="outline" disabled={active} onClick={() => onEdit(item)} aria-label={`${T.editar} ${item.name}`}>
                    <Icon name="edit" className="text-[16px]" />
                    {T.editar}
                  </Button>
                ) : (
                  <Chip tone="neutral">{T.travado}</Chip>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
    </section>
  )
}
