/**
 * reviewer.ts — rotas do SOMPO_REVIEWER / DATA_ADMIN_DEMO (api-contract §10.3).
 *
 * GET  /api/reviewer/portfolio    — SOMPO_REVIEWER · ranqueado por risco desc; 200 vazio sem assignment.
 * POST /api/reviewer/decisions    — SOMPO_REVIEWER · decisão vinculada à identidade autenticada;
 *                                    idempotente por Idempotency-Key (request_id) + UNIQUE(inspection_id).
 * POST /api/reviewer/assignments  — DATA_ADMIN_DEMO (v1 = SOMPO_ADMIN) · atribui escopo ao revisor.
 *
 * Oracle First (S9 / ADR-0005): FR_* via reader/store + motor (Gemini decide, backend guarda).
 */

import { createHash } from 'node:crypto'
import { Router } from 'express'

import { authed } from '../lib/http'
import { parseBody, parseQuery, reviewerDecisionSchema, reviewerAssignmentSchema, reviewerPortfolioQuerySchema } from '../lib/validation'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import { serializeReviewerDecision, serializePage } from '../lib/serialize'
import { getIdempotencyKey, hashBody } from '../lib/idempotency-shared'
import type { InspectionStatus, ReviewerDecisionType } from '../types/contracts'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore, runIdempotentOracle } from '../lib/oracle-app-store'
import { getOracleAppConnection } from '../lib/oracle-transaction'
import { recomputeProfileOracleBestEffort } from '../lib/pipeline-oracle'

export const reviewerRouter = Router()

function maskSerial(serial: string): string {
  if (serial.length <= 4) return '****'
  return `${serial.slice(0, 4)}****${serial.slice(-2)}`
}

export function normalizeReviewerComments(decision: ReviewerDecisionType, comments?: string): string {
  const trimmed = comments?.trim() ?? ''
  if (trimmed.length > 0) return trimmed
  return decision === 'APPROVED_SEAL' ? 'Aprovação sem observações.' : trimmed
}

// ---------------------------------------------------------------------------
// GET /api/reviewer/portfolio
// ---------------------------------------------------------------------------

reviewerRouter.get(
  '/portfolio',
  ...authed(['SOMPO_REVIEWER'], async (req, res) => {
    const query = parseQuery(reviewerPortfolioQuerySchema, req.query, req.requestId)
    if (req.ctx.farmIds.length === 0) {
      res.status(200).json({ ...serializePage([], query.page, query.pageSize, 0), stats: { total: 0, pendingReview: 0, activeSeals: 0, alerts: 0 } })
      return
    }
    const riskRange = query.riskRange ? query.riskRange.split('-').map(Number) as [number, number] : undefined
    const reader = new OracleAppReader()
    const scored = await reader.listScoredInspections({ farmIds: req.ctx.isAdmin ? undefined : req.ctx.farmIds, farmId: query.farmId, operationMode: query.operationMode, riskRange, q: query.q })
    scored.sort((a, b) => b.snapshot.riskScore - a.snapshot.riskScore)
    const checklist = await reader.getChecklist(scored.map((row) => row.inspection.id))
    const activeSeals = await reader.listActiveSeals(req.ctx.isAdmin ? undefined : req.ctx.farmIds)
    const data = scored.map(({ inspection, snapshot, equipment, farm }) => ({
      inspectionId: inspection.id,
      status: inspection.status as InspectionStatus,
      equipment: { id: equipment.id, make: equipment.make, model: equipment.model, serialMasked: maskSerial(equipment.serialNumber), farmCity: farm.city ?? undefined, farmUf: farm.uf ?? undefined },
      riskScore: snapshot.riskScore,
      classification: snapshot.classification,
      needsHumanReview: snapshot.needsHumanReview,
      divergence: snapshot.divergence,
      criticalFailuresCount: checklist.get(inspection.id)?.criticalFailuresCount ?? 0,
      aiConfidence: snapshot.aiConfidence,
      submittedAt: inspection.submittedAt?.toISOString(),
    }))
    const pendingReview = scored.filter((row) => row.inspection.status === 'PENDING_REVIEW').length
    const alerts = scored.filter((row) => row.snapshot.needsHumanReview || row.snapshot.riskScore >= 70).length
    const offset = (query.page - 1) * query.pageSize
    res.status(200).json({ ...serializePage(data.slice(offset, offset + query.pageSize), query.page, query.pageSize, data.length), stats: { total: data.length, pendingReview, activeSeals: activeSeals.length, alerts } })
  }),
)

// ---------------------------------------------------------------------------
// POST /api/reviewer/decisions
// ---------------------------------------------------------------------------

reviewerRouter.post(
  '/decisions',
  ...authed(['SOMPO_REVIEWER'], async (req, res) => {
    const idemKey = getIdempotencyKey(req)
    if (!idemKey) {
      throw ApiErrors.validation('Header Idempotency-Key é obrigatório em decisões', [{ field: 'Idempotency-Key', issue: 'ausente' }], { requestId: req.requestId })
    }
    const body = parseBody(reviewerDecisionSchema, req.body, req.requestId)

    if (req.ctx.userId == null) {
      throw ApiErrors.scopeForbidden('Revisor não sincronizado (S04)', { requestId: req.requestId })
    }
    if (body.decision !== 'APPROVED_SEAL' && !body.comments?.trim()) {
      throw ApiErrors.validation('Comentário obrigatório em REJECTED / RE_INSPECTION_REQUESTED', [{ field: 'comments', issue: 'obrigatório' }], { requestId: req.requestId })
    }

    // Oracle First (ADR-0005/S9): FR_REVIEWER_DECISIONS + transição + selo FR_*.
    const reviewerId = req.ctx.userId
    const result = await runIdempotentOracle(getOracleAppConnection, {
      resourceType: 'reviewer_decisions',
      key: idemKey,
      requestHash: hashBody(body),
      work: async () => {
        const reader = new OracleAppReader()
        const store = new OracleAppStore()

        // Escopo: inspeção ∈ assignment.
        const insp = await reader.getInspection(body.inspectionId)
        if (!insp) throw ApiErrors.notFound('Vistoria não encontrada', { requestId: req.requestId })
        if (!req.ctx.farmIds.includes(insp.farmId)) {
          throw ApiErrors.scopeForbidden('Inspeção fora do assignment do revisor', { requestId: req.requestId })
        }

        // UNIQUE(inspection_id): decisão já existe e difere → 409 STATE_CONFLICT.
        const existing = await reader.getReviewerDecisionByInspection(body.inspectionId)
        if (existing) {
          throw ApiErrors.stateConflict('Decisão já existe para esta vistoria', [{ field: 'inspectionId', issue: 'UNIQUE(inspection_id)' }], { requestId: req.requestId })
        }

        const normalizedComments = normalizeReviewerComments(body.decision, body.comments)
        const decisionHash = createHash('sha256')
          .update([body.inspectionId, body.decision, body.comments ?? '', reviewerId, (body.evidenceReviewed ?? []).sort().join(',')].join('|'))
          .digest('hex')

        const decisionId = uuidv7()
        const decidedAt = new Date()

        // Decisão + transição da vistoria + emissão do selo na MESMA transação.
        let rawToken: string | undefined
        let issuedSealId: string | undefined
        await store.withTransaction(async (tx) => {
          await store.insertReviewerDecision(tx, {
            id: decisionId,
            inspectionId: body.inspectionId,
            reviewerId,
            requestId: idemKey,
            decision: body.decision,
            comments: normalizedComments,
            evidenceReviewed: (body.evidenceReviewed ?? []) as unknown[],
            decisionHash,
          })
          await store.transitionInspectionToDecision(tx, {
            id: body.inspectionId,
            status: body.decision,
            completedAt: decidedAt,
          })

          // APPROVED_SEAL → emite o Selo (transação única).
          if (body.decision === 'APPROVED_SEAL') {
            const seal = await store.issueSeal(tx, {
              id: uuidv7(),
              inspectionId: body.inspectionId,
              reviewerDecisionId: decisionId,
              issuedByClerkId: req.ctx.clerkUserId,
            })
            rawToken = seal.rawToken || undefined
            issuedSealId = seal.sealId
          }
        })

        // Recompute do perfil (a vistoria fechou → janela mudou) — best-effort.
        await recomputeProfileOracleBestEffort(insp.equipmentId)

        const dto = serializeReviewerDecision({
          id: decisionId,
          inspectionId: body.inspectionId,
          reviewerId,
          decision: body.decision,
          comments: normalizedComments,
          evidenceReviewed: (body.evidenceReviewed ?? []) as never,
          decidedAt,
        } as never)
        const responseBody = rawToken ? { ...dto, sealToken: rawToken, sealId: issuedSealId } : dto
        return { status: 201, body: responseBody }
      },
    })

    res.status(result.status).json(result.body)
  }),
)

// ---------------------------------------------------------------------------
// POST /api/reviewer/assignments — DATA_ADMIN_DEMO
// ---------------------------------------------------------------------------

reviewerRouter.post(
  '/assignments',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(reviewerAssignmentSchema, req.body, req.requestId)

    // Oracle First (ADR-0005/S9): FR_SOMPO_ASSIGNMENTS.
    const reader = new OracleAppReader()

    const reviewer = await reader.getUserByClerkId(body.reviewerUserId)
    if (!reviewer || !reviewer.active || reviewer.role !== 'SOMPO_REVIEWER') {
      throw ApiErrors.validation('reviewerUserId deve ser um SOMPO_REVIEWER sincronizado', [{ field: 'reviewerUserId', issue: 'usuário não encontrado ou role incorreta' }], { requestId: req.requestId })
    }

    const sompoOrgs = await reader.listOrganizations({ type: 'SOMPO', page: 1, pageSize: 1 })
    const sompoOrg = sompoOrgs.rows[0]
    if (!sompoOrg) throw ApiErrors.stateConflict('Organização SOMPO não bootstrapada')

    if (body.scopeType === 'FARM' && !body.farmId) {
      throw ApiErrors.validation('scopeType FARM exige farmId', [{ field: 'farmId', issue: 'obrigatório' }], { requestId: req.requestId })
    }
    if (body.scopeType === 'EQUIPMENT' && !body.equipmentId) {
      throw ApiErrors.validation('scopeType EQUIPMENT exige equipmentId', [{ field: 'equipmentId', issue: 'obrigatório' }], { requestId: req.requestId })
    }
    // PORTFOLIO referencia a org CLIENTE de referência (portfolio_org_id). Sem ela o
    // CHECK do banco rejeita o insert → 500. Valida aqui para devolver 400.
    if (body.scopeType === 'PORTFOLIO' && !body.portfolioOrgId) {
      throw ApiErrors.validation('scopeType PORTFOLIO exige portfolioOrgId (org cliente de referência)', [{ field: 'portfolioOrgId', issue: 'obrigatório' }], { requestId: req.requestId })
    }

    const id = uuidv7()
    const store = new OracleAppStore()
    await store.withTransaction(async (tx) => {
      await store.createAssignment(tx, {
        id,
        sompoOrgId: sompoOrg.id,
        reviewerUserId: reviewer.id,
        scopeType: body.scopeType,
        farmId: body.farmId ?? null,
        equipmentId: body.equipmentId ?? null,
        portfolioOrgId: body.portfolioOrgId ?? null,
        status: body.status ?? 'ACTIVE',
        assignedBy: req.ctx.userId ?? null,
      })
    })

    res.status(201).json({
      id,
      reviewerUserId: body.reviewerUserId,
      scopeType: body.scopeType,
      farmId: body.farmId ?? null,
      equipmentId: body.equipmentId ?? null,
      portfolioOrgId: body.portfolioOrgId ?? null,
      status: body.status ?? 'ACTIVE',
    })
  }),
)
