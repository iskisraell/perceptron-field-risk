/**
 * meta-grid.tsx — grade de pares rótulo/valor do Dossiê público (ex.: ano e horas).
 *
 * UI-only: formata valores já expostos pelo DTO LGPD-filtrado (C13). Nunca inventa
 * campo de contrato.
 */

export interface MetaItem {
  label: string
  value: string
}

export function MetaGrid({ items }: { items: MetaItem[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-[18px] gap-y-4 min-[400px]:grid-cols-2">
      {items.map((item) => (
        <div className="min-w-0" key={item.label}>
          <dt className="mb-0.5 block text-[11px] uppercase tracking-[0.12em] text-ink-muted">
            {item.label}
          </dt>
          <dd className="m-0 text-xl font-extrabold text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
