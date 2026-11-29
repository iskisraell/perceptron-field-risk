/**
 * validation.ts — schemas Zod estritos das rotas REST + DTOs de resposta.
 *
 * Fonte canônica: `docs/design/api-contract.md` §5 e `openapi.yaml` (schemas).
 * Regras:
 * - Zod estrito (`.strict()` → `z.strictObject`): chave desconhecida ⇒ 400.
 * - `POST /api/inspections` é caso especial: além do `.strict()`, rejeita a lista
 *   explícita de campos de julgamento de IA (snake_case E camelCase, C9) com mensagem
 *   explicando a política (o score é decidido pelo Gemini no servidor).
 * - Enums em ASCII no banco/API (`BAIXO|MODERADO|ALTO|CRITICO`); rótulo acentuado é UI.
 */

import { z } from 'zod'

import { ApiErrors } from '../types/errors'
import type { ErrorDetail } from '../types/errors'
import type {
  Classification,
  EvidenceSlot,
  EquipmentStatus,
  EvidenceStatus,
  InspectionStatus,
  OperationMode,
  Role,
  ScopeType,
  SealStatus,
  Trend,
} from '../types/contracts'

// ---------------------------------------------------------------------------
// Enums do domínio (C9/C1)
// ---------------------------------------------------------------------------

export const classificationSchema = z.enum(['BAIXO', 'MODERADO', 'ALTO', 'CRITICO'])
export const contextVerdictSchema = z.enum(['NORMAL', 'ATENCAO', 'CRITICO'])
export const trendSchema = z.enum(['MELHORANDO', 'PIORANDO', 'ESTAVEL', 'INSUFICIENTE'])
export const operationModeSchema = z.enum(['CAMPO', 'TRANSPORTE'])
export const evidenceSlotSchema = z.enum(['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE'])
export const evidenceStatusSchema = z.enum(['QUEUED', 'ANALYZING', 'DONE', 'FAILED', 'NEEDS_REVIEW'])
export const inspectionStatusSchema = z.enum([
  'DRAFT', 'SUBMITTED', 'PROCESSING', 'PENDING_REVIEW', 'APPROVED_SEAL', 'REJECTED',
  'RE_INSPECTION_REQUESTED', 'FAILED_UPLOAD', 'PROCESSING_FAILED', 'SUPERSEDED',
])
export const equipmentStatusSchema = z.enum([
  'NEEDS_INITIAL_INSPECTION', 'PENDING_REVIEW', 'APPROVED_SEAL', 'REJECTED',
  'RE_INSPECTION_REQUESTED', 'SEAL_EXPIRED',
])
export const sealStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'EXPIRED', 'SUPERSEDED', 'REVOKED'])
export const reviewerDecisionTypeSchema = z.enum(['APPROVED_SEAL', 'REJECTED', 'RE_INSPECTION_REQUESTED'])
export const scopeTypeSchema = z.enum(['FARM', 'PORTFOLIO', 'EQUIPMENT'])
export const roleSchema = z.enum(['RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'FIELD_OPERATOR'])
export const contentTypeSchema = z.enum(['image/jpeg', 'image/webp', 'image/png', 'image/heic'])
export const sealReasonSchema = z.enum([
  'ELIGIBLE', 'INSUFFICIENT_HISTORY', 'DIVERGENCE_RECURRENT', 'REJECTED_RECENT',
  'CRITICAL_FAILURE_RECENT', 'FRAUD_CONFIRMED', 'SEAL_REVOKED', 'PENDING_REVIEW',
])

export const uuidSchema = z.string().uuid()
export const sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/)

// ---------------------------------------------------------------------------
// Campos de julgamento de IA PROIBIDOS no POST /api/inspections (C9)
// ---------------------------------------------------------------------------

export const AI_JUDGMENT_FIELDS = [
  // camelCase
  'riskScore', 'classification', 'axis', 'divergence', 'evidenceFlags', 'aiConfidence',
  'needsHumanReview', 'recommendation', 'score', 'verdict',
  // snake_case
  'risk_score', 'evidence_flags', 'ai_confidence', 'needs_human_review',
] as const

export type AiJudgmentField = (typeof AI_JUDGMENT_FIELDS)[number]

/**
 * Rejeita qualquer campo de julgamento de IA no corpo do POST /api/inspections,
 * incluindo campos aninhados (sidecar/checklist — C9). Percorre objetos e arrays
 * recursivamente. O guardião NUNCA aceita score/julgamento vindo do cliente
 * (ADR-0001/0003).
 */
export function assertNoAiJudgmentFields(input: unknown, requestId?: string): void {
  const visit = (value: unknown, path: string): void => {
    if (value == null || typeof value !== 'object') return
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`))
      return
    }
    for (const key of Object.keys(value)) {
      if ((AI_JUDGMENT_FIELDS as readonly string[]).includes(key)) {
        throw ApiErrors.validation(
          `"${key}" não é aceito do cliente — o score de vistoria é decidido pelo Gemini no servidor (ADR-0001/0003).`,
          [{ field: `${path}${key}`, issue: 'campo de julgamento de IA proibido' }],
          { requestId },
        )
      }
      visit((value as Record<string, unknown>)[key], `${path}${key}.`)
    }
  }
  visit(input, '')
}

// ---------------------------------------------------------------------------
// Corpos de requisição (api-contract / openapi.yaml)
// ---------------------------------------------------------------------------

export const gpsSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0),
})

export const checklistItemSchema = z.strictObject({
  itemCode: z.string().min(1),
  passed: z.boolean(),
})

export const createInspectionSchema = z.strictObject({
  clientRequestId: uuidSchema,
  equipmentId: uuidSchema,
  farmId: uuidSchema,
  operationMode: operationModeSchema,
  // C4: timestamp local do device ao concluir o wizard (offline-first).
  occurredAt: z.string().datetime({ offset: true }),
  gps: gpsSchema,
  checklist: z.array(checklistItemSchema).min(1),
  // 3 slots já confirmados (DONE): FRONT_VIEW, LATERAL_VIEW, SERIAL_PLATE (C3).
  evidenceAssetIds: z.array(uuidSchema).min(3).max(3),
  // S3/S4: vistoria de abertura conclui e cria a operação de campo vinculada (Oracle First).
  isOpening: z.boolean().optional(),
})

export const signUploadSchema = z.strictObject({
  slot: evidenceSlotSchema,
  contentType: contentTypeSchema,
  sizeBytes: z.number().int().min(1).max(20 * 1024 * 1024),
  inspectionId: uuidSchema.nullable().optional(),
})

export const sidecarSchema = z.strictObject({
  appId: z.string().min(1),
  userId: z.string().min(1),
  deviceId: z.string().min(1),
  gps: gpsSchema,
  timestamp: z.string().datetime({ offset: true }),
  serial: z.string().min(1),
})

export const confirmUploadSchema = z.strictObject({
  uploadId: uuidSchema,
  inspectionId: uuidSchema.nullable().optional(),
  slot: evidenceSlotSchema,
  sha256: sha256HexSchema,
  sizeBytes: z.number().int().positive(),
  sidecar: sidecarSchema,
})

export const createEquipmentSchema = z.strictObject({
  name: z.string().min(1),
  type: z.string().min(1).optional(),
  make: z.string().min(1),
  model: z.string().min(1),
  serialNumber: z.string().min(1),
  fabricationYear: z.number().int().min(1950).max(2100).optional(),
  totalOperatingHours: z.number().min(0).optional(),
  operationModeDefault: operationModeSchema.optional(),
  currentFarmId: uuidSchema,
})

/** Limite de linhas por lote: cabe folgado no `express.json` de 100kb. */
export const MAX_EQUIPMENT_BATCH = 200

/** Item do lote (sem fazenda: ela vem no envelope). Textos aparados; série única por lote. */
export const batchEquipmentItemSchema = z.strictObject({
  name: z.string().trim().min(1).max(255),
  type: z.string().trim().min(1).max(100).optional(),
  make: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(100),
  serialNumber: z.string().trim().min(1).max(255),
  fabricationYear: z.number().int().min(1950).max(2100).optional(),
  totalOperatingHours: z.number().min(0).max(99999999).optional(),
  operationModeDefault: operationModeSchema.optional(),
})

/** Edição de um ativo sem vistoria: só campos de identificação; ao menos um. Horas aceitam null (limpar). */
export const updateEquipmentSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(255).optional(),
    type: z.string().trim().min(1).max(100).optional(),
    make: z.string().trim().min(1).max(100).optional(),
    model: z.string().trim().min(1).max(100).optional(),
    serialNumber: z.string().trim().min(1).max(255).optional(),
    fabricationYear: z.number().int().min(1950).max(2100).optional(),
    totalOperatingHours: z.number().min(0).max(99999999).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'Informe ao menos um campo para atualizar' })

/** Envelope: os itens são validados linha a linha (falha parcial, não 400 do lote). */
export const createEquipmentBatchSchema = z.strictObject({
  farmId: uuidSchema,
  items: z.array(z.unknown()).min(1).max(MAX_EQUIPMENT_BATCH),
})

export const createFarmSchema = z.strictObject({
  name: z.string().min(1),
  city: z.string().min(1),
  uf: z.string().length(2),
  region: z.string().optional(),
  cep: z.string().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  cropType: z.string().optional(),
})

export const reviewerDecisionSchema = z.strictObject({
  inspectionId: uuidSchema,
  decision: reviewerDecisionTypeSchema,
  // Obrigatório quando decision é REJECTED ou RE_INSPECTION_REQUESTED (CHECK no banco).
  comments: z.string().optional(),
  evidenceReviewed: z.array(uuidSchema).optional(),
})

export const reviewerAssignmentSchema = z.strictObject({
  reviewerUserId: z.string().min(1),
  scopeType: scopeTypeSchema,
  farmId: uuidSchema.nullable().optional(),
  // PORTFOLIO referencia a org CLIENTE (FARM/COOPERATIVA) de onde vêm as fazendas do
  // escopo — `portfolio_org_id` no banco (CHECK exige NOT NULL p/ PORTFOLIO, P0.3).
  portfolioOrgId: uuidSchema.nullable().optional(),
  equipmentId: uuidSchema.nullable().optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
})

export const adminCreateOrgSchema = z.strictObject({
  type: z.enum(['SOMPO', 'FARM', 'COOPERATIVA']),
  name: z.string().min(1),
  cnpj: z.string().min(1),
  ownerClerkId: z.string().min(1).optional(),
})

/** Roles de membership de organização (S16 — gestão de clientes pelo console Sompo). */
export const membershipRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'])
export const membershipStatusSchema = z.enum(['INVITED', 'ACTIVE', 'REMOVED'])

/**
 * Atribuição de membro a uma org cliente: identifica o usuário por `userId` OU `email`
 * (exatamente um dos dois — validado no handler para dar mensagem clara), nunca ambos.
 * O usuário PRECISA já existir em `users` (espelho do Clerk): sem convite na v1.
 */
export const adminAddMemberSchema = z.strictObject({
  userId: uuidSchema.optional(),
  email: z.string().min(3).max(255).optional(),
  role: membershipRoleSchema.default('MEMBER'),
})

export const adminUpdateMemberSchema = z.strictObject({
  role: membershipRoleSchema.optional(),
  status: membershipStatusSchema.optional(),
})

export const sealRevokeSchema = z.strictObject({
  reason: z.string().min(1),
})

// ---------------------------------------------------------------------------
// Queries (paginação + filtros)
// ---------------------------------------------------------------------------

export const paginationQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

export const telemetryWindowQuerySchema = z.strictObject({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
})

export const inspectionsListQuerySchema = paginationQuerySchema.extend({
  status: inspectionStatusSchema.optional(),
  farmId: uuidSchema.optional(),
  equipmentId: uuidSchema.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
})

export const equipmentListQuerySchema = paginationQuerySchema.extend({
  farmId: uuidSchema.optional(),
  status: equipmentStatusSchema.optional(),
  q: z.string().optional(),
})

export const reviewerPortfolioQuerySchema = paginationQuerySchema.extend({
  farmId: uuidSchema.optional(),
  riskRange: z.enum(['70-100', '50-69', '0-49']).optional(),
  operationMode: operationModeSchema.optional(),
  q: z.string().optional(),
})

/** Visão macro do portfólio: período + escopo operacional; busca e faixa de risco ficam no detalhe. */
export const reviewerPortfolioOverviewQuerySchema = z.strictObject({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  farmId: uuidSchema.optional(),
  operationMode: operationModeSchema.optional(),
})

/** Calendário de análises (P0) — período por `occurredAt` (C4) + filtros opcionais. */
export const calendarPeriodQuerySchema = paginationQuerySchema.extend({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  farmId: uuidSchema.optional(),
  equipmentId: uuidSchema.optional(),
})

/** Resumo de analytics (P0.3) — período opcional; sem período, usa todo o escopo. */
export const analyticsSummaryQuerySchema = z.strictObject({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  farmId: uuidSchema.optional(),
})

/** Selos prestes a expirar (P0.3) — `days=N` (janela em dias, default 30). */
export const sealsExpiringQuerySchema = z.strictObject({
  days: z.coerce.number().int().min(1).max(365).default(30),
  farmId: uuidSchema.optional(),
})

export const adminLogsQuerySchema = paginationQuerySchema.extend({
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  actorId: uuidSchema.optional(),
  action: z.string().optional(),
})

export const adminOrgsListQuerySchema = paginationQuerySchema.extend({
  type: z.enum(['SOMPO', 'FARM', 'COOPERATIVA']).optional(),
})

export const adminUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().optional(),
})

export const adminSealsListQuerySchema = paginationQuerySchema.extend({
  status: sealStatusSchema.optional(),
})

// ---------------------------------------------------------------------------
// Onboarding autosserviço + fila de papéis (ADR-0006 / ONBOARDING-2026-09-15)
// ---------------------------------------------------------------------------

/** `POST /api/onboarding/bootstrap` — body opcional; `{}` é válido (schema estrito). */
export const onboardingBootstrapSchema = z.strictObject({
  organizationName: z.string().min(1).max(255).optional(),
})

/** `POST /api/onboarding/role-requests` — papel solicitável + nota opcional. */
export const roleRequestCreateSchema = z.strictObject({
  requestedRole: z.enum(['FIELD_OPERATOR', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO']),
  note: z.string().max(500).optional(),
})

/** `POST /api/admin/role-requests/:id/decide` — aprovação/reprovação no console. */
export const roleRequestDecideSchema = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().max(500).optional(),
})

/** `GET /api/admin/role-requests` — status default PENDING (`ALL` = sem filtro). */
export const adminRoleRequestsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'ALL']).default('PENDING'),
})

// ---------------------------------------------------------------------------
// Helpers de parse (Zod → ApiError VALIDATION_ERROR com details)
// ---------------------------------------------------------------------------

export function zodDetails(error: z.ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    issue: issue.message,
  }))
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown, requestId?: string): T {
  const result = schema.safeParse(body)
  if (result.success) return result.data
  throw ApiErrors.validation('Corpo da requisição inválido', zodDetails(result.error), { requestId })
}

export function parseQuery<T>(schema: z.ZodType<T>, query: unknown, requestId?: string): T {
  const result = schema.safeParse(query)
  if (result.success) return result.data
  throw ApiErrors.validation('Query inválida', zodDetails(result.error), { requestId })
}

export function parseParams<T>(schema: z.ZodType<T>, params: unknown, requestId?: string): T {
  const result = schema.safeParse(params)
  if (result.success) return result.data
  throw ApiErrors.validation('Parâmetros de rota inválidos', zodDetails(result.error), { requestId })
}

// ---------------------------------------------------------------------------
// Re-exports de tipos úteis para as rotas
// ---------------------------------------------------------------------------

export type {
  Classification,
  EvidenceSlot,
  EquipmentStatus,
  EvidenceStatus,
  InspectionStatus,
  OperationMode,
  Role,
  ScopeType,
  SealStatus,
  Trend,
}
