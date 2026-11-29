import type { RequestContext } from './context'

export interface HistoryScopeContext extends Pick<RequestContext, 'role' | 'userId' | 'farmIds' | 'isAdmin'> {}

export type HistoryScope =
  | { kind: 'empty' }
  | { kind: 'operator-owned'; operatorId: string }
  | { kind: 'equipment-scoped' }

/**
 * O equipamento pode estar no escopo da fazenda sem que cada vistoria dele
 * esteja no escopo do produtor. O detalhe da vistoria é owner-only para
 * RURAL_USER; manter essa distinção evita criar links que inevitavelmente dão
 * 403.
 */
export function inspectionHistoryScope(ctx: HistoryScopeContext): HistoryScope {
  if (ctx.isAdmin || ctx.role === 'DATA_ADMIN_DEMO') return { kind: 'equipment-scoped' }
  if (ctx.role === 'RURAL_USER') {
    return ctx.userId == null ? { kind: 'empty' } : { kind: 'operator-owned', operatorId: ctx.userId }
  }
  if (ctx.role === 'SOMPO_REVIEWER') return { kind: 'equipment-scoped' }
  return { kind: 'empty' }
}

/** Predicado puro usado pelos testes de contrato e por auditorias de escopo. */
export function canViewInspectionInHistory(
  ctx: HistoryScopeContext,
  inspection: { operatorId: string | null; farmId: string },
): boolean {
  const scope = inspectionHistoryScope(ctx)
  if (scope.kind === 'empty') return false
  if (scope.kind === 'operator-owned') return inspection.operatorId === scope.operatorId
  if (ctx.role === 'SOMPO_REVIEWER') return ctx.farmIds.includes(inspection.farmId)
  return true
}
