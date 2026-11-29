/**
 * inspections.ts — rotas de vistorias (api-contract §9).
 *
 * POST /api/inspections     — RURAL_USER · SOMENTE evidência bruta; campos de IA rejeitados.
 *                              Idempotente por `clientRequestId` (UNIQUE). Pipeline in-process
 *                              (motor em mock → guardião → snapshot → recompute do perfil).
 * GET  /api/inspections     — RURAL_USER · histórico do operador (própria).
 * GET  /api/inspections/:id — RURAL_USER (dono) · SOMPO_REVIEWER (assignment).
 *
 * Oracle First (S9 / ADR-0005): pipeline de vistoria lê/escreve FR_*.
 */

import { Router } from 'express'

import { authed, paramString } from '../lib/http'
import { parseBody, parseQuery } from '../lib/validation'
import { createInspectionSchema, inspectionsListQuerySchema, assertNoAiJudgmentFields } from '../lib/validation'
import { runInspectionPipelineOracle } from '../lib/pipeline-oracle'
import { ApiErrors } from '../types/errors'
import { serializeInspection, serializePage, serializeChecklistItem } from '../lib/serialize'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'
import { uuidv7 } from '../lib/uuid'

export const inspectionsRouter = Router()

// ---------------------------------------------------------------------------
// POST /api/inspections
// ---------------------------------------------------------------------------

inspectionsRouter.post(
  '/',
  ...authed(['RURAL_USER'], async (req, res) => {
    // 1) Política de ouro: rejeita campos de julgamento de IA (snake_case E camelCase).
    assertNoAiJudgmentFields(req.body, req.requestId)

    // 2) Validação estrita Zod.
    const body = parseBody(createInspectionSchema, req.body, req.requestId)

    // 3) Escopo: farm ∈ ctx.farmIds (o claim gateia a rota; o banco gateia a linha).
    if (!req.ctx.farmIds.includes(body.farmId)) {
      throw ApiErrors.scopeForbidden('Fazenda fora do escopo do usuário', { requestId: req.requestId })
    }
    if (req.ctx.userId == null) {
      throw ApiErrors.scopeForbidden(
        'Usuário ainda não sincronizado (S04: aguardando webhook Clerk). Sem identidade interna não é possível submeter vistoria.',
        { requestId: req.requestId },
      )
    }

    // Oracle First (ADR-0005): pipeline de vistoria lê/escreve FR_*.
    const reader = new OracleAppReader()

    // Idempotência por clientRequestId (retry → 200 com a existente).
    const existing = await reader.getInspectionByClientRequestId(body.clientRequestId)
    if (existing) {
      const full = await reader.getInspectionFull(existing.id)
      if (!full) throw ApiErrors.internal('Vistoria existente não encontrada no replay', { requestId: req.requestId })
      // Replay de abertura: recupera a operação vinculada (o retry deve devolver o
      // MESMO operationId do sucesso original — idempotência do turno).
      const linkedOperation = await reader.getOperationByOpeningInspectionId(existing.id)
      res.status(200).json({
        ...serializeInspection(full.inspection as never, {
          checklist: full.checklist.map(serializeChecklistItem),
          evidence: full.evidence as never,
          geminiAnalysis: full.geminiAnalysis as never,
          scoreSnapshot: full.scoreSnapshot as never,
        }),
        ...(linkedOperation ? { operationId: linkedOperation.id } : {}),
      })
      return
    }

    const outcome = await runInspectionPipelineOracle({
      equipmentId: body.equipmentId,
      farmId: body.farmId,
      operatorUserId: req.ctx.userId,
      clientRequestId: body.clientRequestId,
      operationMode: body.operationMode,
      occurredAt: new Date(body.occurredAt),
      gps: body.gps,
      checklist: body.checklist,
      evidenceAssetIds: body.evidenceAssetIds,
      requestId: req.requestId,
    })

    const full = await reader.getInspectionFull(outcome.inspectionId)
    if (!full) throw ApiErrors.internal('Falha ao carregar vistoria criada', { requestId: req.requestId })

    // S3/S4: vistoria de abertura (isOpening) cria a operação START_PENDING vinculada
    // (openingInspectionId) e devolve `operationId` na resposta.
    let openingOperationId: string | undefined
    if (body.isOpening === true && req.ctx.userId != null) {
      const store = new OracleAppStore()
      const farm = await reader.getFarm(body.farmId)
      if (!farm) throw ApiErrors.internal('Fazenda não encontrada ao criar operação de abertura', { requestId: req.requestId })
      const operationId = uuidv7()
      await store.withTransaction(async (tx) => {
        await store.createOperation(tx, {
          id: operationId,
          organizationId: farm.organizationId,
          farmId: body.farmId,
          equipmentId: body.equipmentId,
          operatorId: req.ctx.userId!,
          openingInspectionId: outcome.inspectionId,
        })
        // A operação nasce START_PENDING; o STARTED é emitido na transição
        // POST /api/operations/:id/start (ledger fiel — sem STARTED duplicado).
        await store.writeAudit(tx, {
          entityType: 'operation',
          entityId: operationId,
          actorId: req.ctx.userId,
          action: 'CREATE',
          after: { id: operationId, status: 'START_PENDING', farmId: body.farmId, equipmentId: body.equipmentId, openingInspectionId: outcome.inspectionId },
          requestId: req.requestId,
        })
      })
      openingOperationId = operationId
    }

    res.status(201).json({
      ...serializeInspection(full.inspection as never, {
        checklist: full.checklist.map(serializeChecklistItem),
        evidence: full.evidence as never,
        geminiAnalysis: full.geminiAnalysis as never,
        scoreSnapshot: full.scoreSnapshot as never,
      }),
      ...(openingOperationId ? { operationId: openingOperationId } : {}),
    })
  }),
)

// ---------------------------------------------------------------------------
// GET /api/inspections — histórico do operador (RURAL_USER, própria)
// ---------------------------------------------------------------------------

inspectionsRouter.get(
  '/',
  ...authed(['RURAL_USER'], async (req, res) => {
    const query = parseQuery(inspectionsListQuerySchema, req.query, req.requestId)
    if (req.ctx.userId == null) {
      res.status(200).json(serializePage([], query.page, query.pageSize, 0))
      return
    }

    if (query.farmId && !req.ctx.farmIds.includes(query.farmId)) {
      res.status(200).json(serializePage([], query.page, query.pageSize, 0))
      return
    }
    const result = await new OracleAppReader().listInspections({
      operatorId: req.ctx.userId,
      farmId: query.farmId,
      status: query.status,
      equipmentId: query.equipmentId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.status(200).json(serializePage(result.rows.map((row) => serializeInspection(row as never)), query.page, query.pageSize, result.total ?? result.rows.length))
  }),
)

// ---------------------------------------------------------------------------
// GET /api/inspections/:id — dono ou assignment
// ---------------------------------------------------------------------------

inspectionsRouter.get(
  '/:id',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER'], async (req, res) => {
    const inspectionId = paramString(req, 'id')
    const reader = new OracleAppReader()
    const full = await reader.getInspectionFull(inspectionId)
    if (!full) throw ApiErrors.notFound('Vistoria não encontrada', { requestId: req.requestId })
    const isOwner = req.ctx.userId != null && full.inspection.operatorId === req.ctx.userId
    const reviewerInScope = req.ctx.role === 'SOMPO_REVIEWER' && req.ctx.farmIds.includes(full.inspection.farmId)
    if (!isOwner && !reviewerInScope) throw ApiErrors.scopeForbidden('Sem acesso a esta vistoria', { requestId: req.requestId })
    const hideOperator = req.ctx.role === 'SOMPO_REVIEWER' && !isOwner
    res.status(200).json(serializeInspection(full.inspection as never, {
      checklist: full.checklist.map(serializeChecklistItem),
      evidence: full.evidence as never,
      geminiAnalysis: full.geminiAnalysis as never,
      scoreSnapshot: full.scoreSnapshot as never,
      hideOperator,
    }))
  }),
)
