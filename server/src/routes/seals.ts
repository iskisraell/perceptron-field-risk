/**
 * seals.ts — rotas de selo (api-contract §10.4).
 *
 * POST /api/seals/:id/revoke — SOMPO_REVIEWER · DATA_ADMIN_DEMO
 *   Body `{ reason: string }` OBRIGATÓRIO. `revokedBy` vem do auth (nunca do body).
 *   Escopo: revisor → selo cujo equipamento está numa farm ∈ ctx.farmIds; admin → global.
 *   Idempotente: selo já REVOKED → 200 no-op; EXPIRED → 200 no-op informando.
 *   Audit-log (entityType 'seal', action 'SEAL_REVOKE', motivo) — padrão admin.ts.
 *
 * POST /api/seals/:id/reissue — SOMPO_REVIEWER · DATA_ADMIN_DEMO · RURAL_USER
 *   Sem body. Rotaciona o QR do selo ACTIVE: desativa o token anterior e emite um novo
 *   (o token cru aparece UMA vez, como na emissão — D4). Escopo idêntico ao revoke
 *   (admin global; revisor/produtor só com a farm atual do equipamento em ctx.farmIds).
 *
 * Oracle First (S9 / ADR-0005): revogação em FR_SEALS/FR_QR_TOKENS/FR_EQUIPMENT;
 * reemissão em FR_QR_TOKENS (+ trava de FR_SEALS).
 */

import { createHash, randomBytes } from 'node:crypto'

import { Router } from 'express'

import { authed, paramString, type AsyncHandler } from '../lib/http'
import { parseBody, sealRevokeSchema } from '../lib/validation'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import type { Role } from '../types/contracts'
import { OracleAppStore } from '../lib/oracle-app-store'
import { OracleAppReader } from '../lib/oracle-app-reader'

export const sealsRouter = Router()

// ---------------------------------------------------------------------------
// POST /api/seals/:id/revoke
// ---------------------------------------------------------------------------

sealsRouter.post(
  '/:id/revoke',
  ...authed(['SOMPO_REVIEWER', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(sealRevokeSchema, req.body, req.requestId)
    const sealId = paramString(req, 'id')

    const reader = new OracleAppReader()
    const oracleSeal = await reader.getSeal(sealId)
    if (!oracleSeal) throw ApiErrors.notFound('Selo não encontrado', { requestId: req.requestId })

    // Escopo por linha (admin vê tudo; revisor restringe à farm do assignment).
    if (!req.ctx.isAdmin) {
      const equipment = await reader.getEquipment(oracleSeal.equipmentId)
      if (!equipment?.currentFarmId || !req.ctx.farmIds.includes(equipment.currentFarmId)) {
        throw ApiErrors.scopeForbidden('Selo fora do assignment do revisor', { requestId: req.requestId })
      }
    }

    const store = new OracleAppStore()
    const outcome = await store.withTransaction(async (tx) => {
      const revokeResult = await store.revokeSeal(tx, {
        sealId,
        revokedByClerkId: req.ctx.clerkUserId,
        reason: body.reason,
        requestId: req.requestId,
      })
      // Audit-log SOMENTE na transição real (replay/EXPIRED não poluem o trilho).
      if (revokeResult.applied) {
        await store.writeAudit(tx, {
          entityType: 'seal',
          entityId: sealId,
          actorId: req.ctx.userId,
          action: 'SEAL_REVOKE',
          before: { status: 'ACTIVE' },
          after: { status: revokeResult.status, reason: body.reason, revokedBy: req.ctx.clerkUserId },
          requestId: req.requestId,
        })
      }
      return revokeResult
    })

    res.status(200).json({ id: outcome.sealId, status: outcome.status })
  }),
)

// ---------------------------------------------------------------------------
// POST /api/seals/:id/reissue
// ---------------------------------------------------------------------------

/** Papéis que podem reemitir o QR: admin, revisor e o produtor dono do equipamento. */
export const SEAL_REISSUE_ROLES: Role[] = ['SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'RURAL_USER']

export const reissueSealHandler: AsyncHandler = async (req, res) => {
  const sealId = paramString(req, 'id')

  const reader = new OracleAppReader()
  const oracleSeal = await reader.getSeal(sealId)
  if (!oracleSeal) throw ApiErrors.notFound('Selo não encontrado', { requestId: req.requestId })

  // Escopo por linha (admin vê tudo; revisor/produtor restringem à farm do equipamento).
  if (!req.ctx.isAdmin) {
    const equipment = await reader.getEquipment(oracleSeal.equipmentId)
    if (!equipment?.currentFarmId || !req.ctx.farmIds.includes(equipment.currentFarmId)) {
      throw ApiErrors.scopeForbidden('Selo fora do escopo do solicitante', { requestId: req.requestId })
    }
  }

  if (oracleSeal.status !== 'ACTIVE') {
    throw ApiErrors.stateConflict(
      `Selo não pode ter o QR reemitido no estado ${oracleSeal.status}`,
      [{ field: 'status', issue: `reemissão só é aplicável a ACTIVE (${oracleSeal.status})` }],
      { requestId: req.requestId },
    )
  }

  // Token opaco (~43 chars base64url). Só o hash é persistido; o claro volta uma vez (D4).
  const rawToken = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(rawToken).digest('hex')
  const tokenId = uuidv7()
  const expiresAt = oracleSeal.validUntil ?? null

  const store = new OracleAppStore()
  await store.withTransaction(async (tx) => {
    await store.rotateQrToken(tx, { id: tokenId, sealId, tokenHash, expiresAt, requestId: req.requestId })
    await store.writeAudit(tx, {
      entityType: 'seal',
      entityId: sealId,
      actorId: req.ctx.userId,
      action: 'UPDATE',
      after: { event: 'QR_REISSUED', tokenId, expiresAt },
      requestId: req.requestId,
    })
  })

  res.status(200).json({ id: sealId, token: rawToken, validUntil: expiresAt ? expiresAt.toISOString() : null })
}

sealsRouter.post('/:id/reissue', ...authed(SEAL_REISSUE_ROLES, reissueSealHandler))