/**
 * checklist-catalog.ts — seed canônico do catálogo de checklist (C6).
 *
 * S9 / ADR-0005: o seed vivia em `db/schema.ts` (schema Drizzle/Postgres removido).
 * Migrado para um módulo neutro (sem dependência de banco) e consumido pela fixture
 * demo (`db/fixtures/demo/build.ts`) e pelo pipeline Oracle (validação de itemCode).
 */

import type { ChecklistAxis } from '../types/contracts'

export interface ChecklistCatalogItem {
  itemCode: string
  labelPt: string
  axis: ChecklistAxis
  isCriticalFailure: boolean
  weight: number
  sortOrder: number
}

/** Seed canônico do catálogo de checklist (C6) — ver docs/design/contracts-canonicos.md §4. */
export const checklistItemsCatalogSeed = [
  { itemCode: 'MAINTENANCE_UP_TO_DATE', labelPt: 'Manutenção preventiva em dia', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: true, weight: 20, sortOrder: 1 },
  { itemCode: 'TRAINED_OPERATOR', labelPt: 'Operador habilitado/treinado', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: false, weight: 15, sortOrder: 2 },
  { itemCode: 'PROPER_STORAGE', labelPt: 'Estocagem adequada', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: false, weight: 10, sortOrder: 3 },
  { itemCode: 'NO_VISIBLE_LEAK', labelPt: 'Sem vazamento visível', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: true, weight: 25, sortOrder: 4 },
  { itemCode: 'PPE_PRESENT', labelPt: 'EPI presente', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: false, weight: 15, sortOrder: 5 },
  { itemCode: 'CLEAR_AREA', labelPt: 'Área livre de obstáculos', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: false, weight: 10, sortOrder: 6 },
  { itemCode: 'SECURE_LASHING', labelPt: 'Amarras/transporte seguro', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: true, weight: 10, sortOrder: 7 },
  { itemCode: 'DOCS_OK', labelPt: 'Documentação em dia', axis: 'OPERATIONAL_COMPLIANCE', isCriticalFailure: false, weight: 5, sortOrder: 8 },
] as const satisfies readonly ChecklistCatalogItem[]