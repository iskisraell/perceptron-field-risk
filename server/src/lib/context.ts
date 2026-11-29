/**
 * context.ts — contexto de escopo por linha (`req.ctx`).
 *
 * RBAC em 2 camadas (api-contract §1.2): o claim gateia a rota (`requireRole`); o banco
 * gateia a linha (`req.ctx.farmIds` / escopo do revisor). `resolveContext` monta este
 * objeto a partir do usuário autenticado + memberships + farms + assignments.
 *
 * Regra cross-tenant: toda leitura/escrita aplica `req.ctx` — omitir o filtro vira
 * vazamento de dados entre organizações.
 */

import type { Role, ScopeType } from '../types/contracts'

/** Entrada de escopo do revisor (`sompo_access_assignments`). */
export interface ReviewerScopeEntry {
  scopeType: ScopeType
  farmId: string | null
  equipmentId: string | null
  /** PORTFOLIO: org cliente (FARM/COOPERATIVA) de referência — escopo por org (P0.3). */
  portfolioOrgId: string | null
}

export interface RequestContext {
  /** `users.id` (uuid interno) — null quando o usuário ainda não foi sincronizado (S04). */
  userId: string | null
  /** Identidade Clerk (`user_...`). */
  clerkUserId: string
  /** Papel resolvido (claim primeiro, espelho do banco como fallback). */
  role: Role
  /** Ids das organizações que o usuário tem membership ATIVA. */
  orgIds: string[]
  /** Fazendas em escopo (orgs do RURAL_USER / assignments do revisor). */
  farmIds: string[]
  /** Escopos explícitos do revisor. */
  reviewerScope: ReviewerScopeEntry[]
  /** DATA_ADMIN_DEMO enxerga o tenant inteiro. */
  isAdmin: boolean
}

export const EMPTY_CONTEXT: RequestContext = {
  userId: null,
  clerkUserId: '',
  role: 'RURAL_USER',
  orgIds: [],
  farmIds: [],
  reviewerScope: [],
  isAdmin: false,
}
