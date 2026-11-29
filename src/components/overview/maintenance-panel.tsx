/**
 * maintenance-panel.tsx — manutenção e uso da frota (Dashboard).
 *
 * Só formata fatos já vindos da API: horímetro (`totalOperatingHours` do
 * equipamento), conformidade operacional do perfil (`compliance.inconsistentAxis`)
 * e, quando há crosswalk confirmado, km real de telemetria (Oracle, base de
 * terceiro). Nenhum cálculo de score aqui.
 */
import { Link } from 'react-router-dom'
import type { Classification, Equipment, EquipmentProfile } from '../../lib/api'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { Button } from '../ui/Button'

export interface MaintenanceEntry {
  equipmentId: string
  label: string
  hours: number | null
  classification: Classification
  reason: string
}

export interface MaintenanceData {
  avgHours: number | null
  pendingCompliance: number
  pending: MaintenanceEntry[]
}

const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  CRITICO: 'red',
  ALTO: 'amber',
  MODERADO: 'neutral',
  BAIXO: 'green',
}

const CLASSIFICATION_RANK: Record<Classification, number> = { CRITICO: 0, ALTO: 1, MODERADO: 2, BAIXO: 3 }

export function buildMaintenanceData(equipment: Equipment[], profiles: Record<string, EquipmentProfile>): MaintenanceData {
  const withHours = equipment.filter((item): item is Equipment & { totalOperatingHours: number } => item.totalOperatingHours != null)
  const avgHours = withHours.length > 0 ? Math.round(withHours.reduce((acc, item) => acc + item.totalOperatingHours, 0) / withHours.length) : null

  const pending: MaintenanceEntry[] = []
  for (const item of equipment) {
    const profile = profiles[item.id]
    if (!profile) continue
    const inconsistent = profile.compliance?.inconsistentAxis
    const highClassification = profile.assetClassification === 'ALTO' || profile.assetClassification === 'CRITICO'
    const nonCompliant = inconsistent ? inconsistent.includes('operational_compliance') : false
    if (!nonCompliant && !highClassification) continue

    const reason = nonCompliant
      ? profile.compliance?.observations?.[0] ?? 'Eixo de conformidade operacional inconsistente'
      : `Classificação ${profile.assetClassification.toLowerCase()}`

    pending.push({
      equipmentId: item.id,
      label: `${item.make} ${item.model}`,
      hours: item.totalOperatingHours ?? null,
      classification: profile.assetClassification,
      reason,
    })
  }

  pending.sort((a, b) => CLASSIFICATION_RANK[a.classification] - CLASSIFICATION_RANK[b.classification] || (b.hours ?? 0) - (a.hours ?? 0))

  return { avgHours, pendingCompliance: pending.length, pending }
}

function formatKm(value: number): string {
  if (value >= 1000) return `${(value / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil km`
  return `${Math.round(value)} km`
}

export function MaintenancePanel({
  equipment,
  profiles,
  telemetryKm = 0,
  telemetrySampleSize = 0,
}: {
  equipment: Equipment[]
  profiles: Record<string, EquipmentProfile>
  telemetryKm?: number
  telemetrySampleSize?: number
}) {
  const { avgHours, pendingCompliance, pending } = buildMaintenanceData(equipment, profiles)
  const visible = pending.slice(0, 4)

  return (
    <Card className="flex h-full min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Manutenção</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">
            {pendingCompliance === 0 ? 'Nenhum equipamento pendente' : pendingCompliance === 1 ? '1 equipamento pede manutenção' : `${pendingCompliance} equipamentos pedem manutenção`}
          </h2>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="build" className="text-[19px]" />
        </span>
      </div>

      {pending.length === 0 ? (
        <div className="mt-5 rounded-[12px] bg-success-soft px-4 py-4">
          <p className="m-0 text-[14px] font-bold text-success-dark">Frota sem pendências de manutenção.</p>
        </div>
      ) : (
        <ul className="m-0 mt-5 flex list-none flex-col gap-2 p-0">
          {visible.map((entry) => <MaintenanceRow key={entry.equipmentId} entry={entry} />)}
        </ul>
      )}

      {(avgHours != null || telemetrySampleSize > 0 || pendingCompliance > visible.length) && (
        <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0">
            {avgHours != null && (
              <p className="m-0 text-[12px] font-semibold text-ink-muted">
                Uso médio da frota: <span className="font-extrabold text-ink">{avgHours}h</span>
              </p>
            )}
            {telemetrySampleSize > 0 && (
              <p className="m-0 mt-1 text-[12px] font-semibold text-ink-muted">
                Telemetria real: <span className="font-extrabold text-ink">{formatKm(telemetryKm)}</span> em {telemetrySampleSize} {telemetrySampleSize === 1 ? 'ativo vinculado' : 'ativos vinculados'}
              </p>
            )}
          </div>
          {pendingCompliance > visible.length && <Button to="/fleet" variant="outline" size="sm" className="shrink-0">Ver frota</Button>}
        </div>
      )}
    </Card>
  )
}

function MaintenanceRow({ entry }: { entry: MaintenanceEntry }) {
  return (
    <li>
      <Link
        to={`/equipment/${entry.equipmentId}`}
        className="group flex items-center gap-3 rounded-[12px] border border-line px-3.5 py-3 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface-subtle"
        aria-label={`Abrir ${entry.label}`}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-subtle text-brand-dark">
          <Icon name="build" className="text-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-extrabold text-ink">{entry.label}</span>
          <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-muted">
            {entry.reason}{entry.hours != null ? ` · ${entry.hours}h` : ''}
          </span>
        </span>
        <Chip tone={CLASSIFICATION_TONE[entry.classification]} className="hidden sm:inline-flex">{entry.classification}</Chip>
        <Icon name="chevron_right" className="shrink-0 text-[17px] text-ink-soft transition group-hover:text-ink" />
      </Link>
    </li>
  )
}
