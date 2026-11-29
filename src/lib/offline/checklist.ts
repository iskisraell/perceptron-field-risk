/**
 * checklist.ts — catálogo local C6 (spec UX §2.2 / contracts-canonicos §4).
 *
 * O catálogo é seed no backend; como não há endpoint de leitura do catálogo no
 * contrato v1, o wizard usa esta cópia local canônica. Todo item pertence ao eixo
 * `OPERATIONAL_COMPLIANCE` (declarado pelo operador) — NUNCA vira
 * `PHYSICAL_CONDITION`/`CONTEXT` (outras fontes: visão e ambiente).
 *
 * O frontend NÃO calcula peso/nota (ADR-0001). A contagem de falhas críticas é
 * usada apenas para a prévia local (indicativa) e para a mensagem de revisão.
 */

export interface ChecklistItemDef {
  itemCode: string
  label: string
  isCriticalFailure: boolean
}

/** Seed canônico C6 — criticalidade v1 (contratos-canonicos §4). */
export const CHECKLIST_ITEMS: readonly ChecklistItemDef[] = [
  { itemCode: 'MAINTENANCE_UP_TO_DATE', label: 'Manutenção em dia', isCriticalFailure: true },
  { itemCode: 'TRAINED_OPERATOR', label: 'Operador treinado', isCriticalFailure: false },
  { itemCode: 'PROPER_STORAGE', label: 'Armazenamento adequado', isCriticalFailure: false },
  { itemCode: 'NO_VISIBLE_LEAK', label: 'Sem vazamento visível', isCriticalFailure: true },
  { itemCode: 'PPE_PRESENT', label: 'EPI presente', isCriticalFailure: false },
  { itemCode: 'CLEAR_AREA', label: 'Área limpa / desobstruída', isCriticalFailure: false },
  { itemCode: 'SECURE_LASHING', label: 'Amarração segura', isCriticalFailure: true },
  { itemCode: 'DOCS_OK', label: 'Documentação em ordem', isCriticalFailure: false },
]

/** Nº de itens críticos marcados como "Não" (gate C7: ≥1 → PENDING_REVIEW). */
export function criticalFailuresCount(checklist: Record<string, boolean>): number {
  return CHECKLIST_ITEMS.filter(
    (item) => item.isCriticalFailure && checklist[item.itemCode] === false,
  ).length
}

/** Nº de itens com resposta Sim/Não (para validação de completude). */
export function answeredCount(checklist: Record<string, boolean>): number {
  return CHECKLIST_ITEMS.filter((item) => typeof checklist[item.itemCode] === 'boolean').length
}

/** True quando há pelo menos uma falha crítica declarada. */
export function hasCriticalFailure(checklist: Record<string, boolean>): boolean {
  return CHECKLIST_ITEMS.some(
    (item) => item.isCriticalFailure && checklist[item.itemCode] === false,
  )
}
