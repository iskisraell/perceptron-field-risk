/**
 * seal-badge.tsx — apresentação do Selo Sompo (CPC) no Dossiê público (spec §7.2).
 *
 * `SealStatus` e `SealReason` são enums estruturados do contrato (C13). O rótulo
 * pt-BR acentuado é responsabilidade da UI; `seal.reason` NUNCA é texto livre
 * (nunca comentário de revisor).
 */

import type { SealReason, SealStatus } from '../../lib/api'
import { SealStatusBadge } from '../ui/StatusBadge'

const SEAL_STATUS_LABEL: Record<SealStatus, string> = {
  ACTIVE: 'Selo ativo',
  DRAFT: 'Selo pendente',
  EXPIRED: 'Selo vencido',
  SUPERSEDED: 'Selo substituído',
  REVOKED: 'Selo revogado',
}

/** Rótulo pt-BR acentuado do status do selo (UI). */
export function sealStatusLabel(status: SealStatus): string {
  return SEAL_STATUS_LABEL[status]
}

export function SealBadge({ status }: { status: SealStatus }) {
  return <SealStatusBadge status={status} />
}

const SEAL_REASON_LABEL: Record<SealReason, string> = {
  ELIGIBLE: 'Elegível',
  INSUFFICIENT_HISTORY: 'Histórico insuficiente',
  DIVERGENCE_RECURRENT: 'Divergência recorrente',
  REJECTED_RECENT: 'Rejeição recente',
  CRITICAL_FAILURE_RECENT: 'Falha crítica recente',
  FRAUD_CONFIRMED: 'Irregularidade confirmada',
  SEAL_REVOKED: 'Selo revogado',
  PENDING_REVIEW: 'Em revisão',
  SUPERSEDED: 'Selo substituído',
  EXPIRED: 'Selo vencido',
}

/** Rótulo pt-BR acentuado do motivo do selo (enum estruturado C13). */
export function sealReasonLabel(reason: SealReason): string {
  return SEAL_REASON_LABEL[reason]
}
