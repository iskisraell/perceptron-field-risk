/**
 * StatusBadge.tsx — badges de status (equipamento, vistoria, selo).
 *
 * Enums em ASCII no contrato (BAIXO, PENDING_REVIEW, ...); o rótulo acentuado
 * pt-BR é responsabilidade da UI (contracts-canonicos.md).
 * API idêntica à versão antiga em fleet/status-badge.tsx, agora com Tailwind.
 */

import type { EquipmentStatus, InspectionStatus, SealStatus } from '../../lib/api'

export type StatusTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'brand'

const TONES: Record<StatusTone, string> = {
  neutral: 'border border-line bg-surface-subtle text-ink-muted',
  ok: 'bg-success-soft text-success-dark',
  warn: 'bg-warning-soft text-warning-dark',
  danger: 'bg-danger-soft text-danger-dark',
  brand: 'bg-brand-soft text-brand-dark',
}

export interface StatusBadgeProps {
  tone?: StatusTone
  label: string
}

export function StatusBadge({ tone = 'neutral', label }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-3 text-[11px] font-bold uppercase tracking-[0.06em] ${TONES[tone]}`}
    >
      {label}
    </span>
  )
}

const EQUIPMENT_STATUS_META: Record<EquipmentStatus, { label: string; tone: StatusTone }> = {
  NEEDS_INITIAL_INSPECTION: { label: 'Aguardando 1ª vistoria', tone: 'neutral' },
  PENDING_REVIEW: { label: 'Aguardando revisão', tone: 'warn' },
  APPROVED_SEAL: { label: 'Selo ativo', tone: 'ok' },
  REJECTED: { label: 'Não aprovado', tone: 'danger' },
  RE_INSPECTION_REQUESTED: { label: 'Nova vistoria pedida', tone: 'warn' },
  SEAL_EXPIRED: { label: 'Selo vencido · re-inspecionar', tone: 'warn' },
}

export function EquipmentStatusBadge({ status, sealConfirmed }: { status: EquipmentStatus; sealConfirmed?: boolean }) {
  const meta =
    status === 'APPROVED_SEAL' && sealConfirmed === false
      ? { label: 'Selo não confirmado', tone: 'warn' as const }
      : EQUIPMENT_STATUS_META[status]
  return <StatusBadge tone={meta.tone} label={meta.label} />
}

/** Rótulo pt-BR acentuado do status do equipamento (UI). */
export function equipmentStatusLabel(status: EquipmentStatus): string {
  return EQUIPMENT_STATUS_META[status].label
}

const INSPECTION_STATUS_META: Record<InspectionStatus, { label: string; tone: StatusTone }> = {
  DRAFT: { label: 'Rascunho', tone: 'neutral' },
  SUBMITTED: { label: 'Enviada · aguardando análise', tone: 'neutral' },
  PROCESSING: { label: 'Em análise', tone: 'brand' },
  PENDING_REVIEW: { label: 'Aguardando revisão de especialista', tone: 'warn' },
  APPROVED_SEAL: { label: 'Aprovada · selo emitido', tone: 'ok' },
  REJECTED: { label: 'Vistoria não aprovada', tone: 'danger' },
  RE_INSPECTION_REQUESTED: { label: 'Nova vistoria pedida', tone: 'warn' },
  FAILED_UPLOAD: { label: 'Falha no envio', tone: 'danger' },
  PROCESSING_FAILED: { label: 'Falha na análise', tone: 'danger' },
  SUPERSEDED: { label: 'Substituída por vistoria recente', tone: 'neutral' },
}

export function InspectionStatusBadge({ status }: { status: InspectionStatus }) {
  const meta = INSPECTION_STATUS_META[status]
  return <StatusBadge tone={meta.tone} label={meta.label} />
}

/** Rótulo pt-BR acentuado do status da vistoria (UI). */
export function inspectionStatusLabel(status: InspectionStatus): string {
  return INSPECTION_STATUS_META[status].label
}

const SEAL_STATUS_META: Record<SealStatus, { label: string; tone: StatusTone }> = {
  DRAFT: { label: 'Selo pendente', tone: 'neutral' },
  ACTIVE: { label: 'Selo ativo', tone: 'ok' },
  EXPIRED: { label: 'Selo vencido', tone: 'warn' },
  SUPERSEDED: { label: 'Selo substituído', tone: 'neutral' },
  REVOKED: { label: 'Selo revogado', tone: 'danger' },
}

export function SealStatusBadge({ status }: { status: SealStatus }) {
  const meta = SEAL_STATUS_META[status]
  return <StatusBadge tone={meta.tone} label={meta.label} />
}
