/**
 * dossier.ts — Dossiê de Saúde público (comprador/revenda, SEM auth) — api-contract §10.6.
 *
 * GET /api/public/dossiers/:token
 * - Token opaco (~43 chars base64url); só o hash (`token_hash`) fica no banco (defog §4.3).
 * - Rate limit 10 req/min/IP. 404 genérico para token inexistente/revogado (não confirma
 *   existência). Headers anti-abuso: Cache-Control: no-store · X-Robots-Tag: noindex,nofollow.
 * - DTO LGPD-filtrado (C13): SOMENTE make, model, fabrication_year, total_operating_hours,
 *   asset_classification, trend, seal {status, valid_until, reason-enum}, o histórico
 *   terminal de vistorias e `photoAvailable` (existência da foto, nunca a imagem). NUNCA
 *   serial (nem mascarado), cidade/região, GPS, operador ou as demais fotos.
 *
 * GET /api/public/dossiers/:token/photo (B-1 — pedido do dono no dossiê público)
 * - Exceção explícita e estreita ao C13: serve APENAS a evidência LATERAL_VIEW mais
 *   recente do ativo (a mesma capa usada pela frota). Os bytes saem por esta rota do
 *   próprio dossiê, gateada pelo MESMO token/resolução da rota principal; nunca devolvemos
 *   URL assinada no payload (URL vaza fora do token e expira). Sem LATERAL_VIEW → 404.
 * - Seguem proibidos: serial, cidade/região, GPS, operador e as demais fotos.
 */

import { createHash } from 'node:crypto'
import { Router } from 'express'
import type { NextFunction, Request, Response } from 'express'

import { paramString } from '../lib/http'
import { rateLimit, hashIp, clientIp } from '../lib/rateLimit'
import { ApiErrors } from '../types/errors'
import { serializeDossier, DOSSIER_DISCLAIMER } from '../lib/serialize'
import type { EquipmentProfileVerdict, SealReason, SealStatus } from '../types/contracts'
import { OracleAppReader, type OracleEquipmentRow, type OracleSealRow } from '../lib/oracle-app-reader'
import { OracleAppStore, type DossierAccessLogParams } from '../lib/oracle-app-store'
import { getPublicJwks } from '../lib/seal-signing'
import { getStorageClient, extFromContentType } from '../lib/s3'

export const dossierRouter = Router()

/** Headers anti-abuso do Dossiê — antes do rate limit (D0): valem também em 404/429. */
function antiAbuseHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Robots-Tag', 'noindex,nofollow')
  next()
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Mapa de estado do certificado → SealReason (enum estruturado, C13 — nunca comentário livre).
 *  D2: estado do certificado ≠ elegibilidade. EXPIRED/SUPERSEDED viram motivo próprio; só
 *  REVOKED (que some do ar) nunca é exposto. */
function sealReasonFor(status: SealStatus): SealReason {
  switch (status) {
    case 'ACTIVE':
      return 'ELIGIBLE'
    case 'EXPIRED':
      return 'EXPIRED'
    case 'SUPERSEDED':
      return 'SUPERSEDED'
    case 'REVOKED':
    case 'DRAFT':
      return 'PENDING_REVIEW' // inalcançável no corpo servido (ambos caem em 404 antes)
  }
}

type DossierResolution =
  | { ok: true; seal: OracleSealRow; equipment: OracleEquipmentRow }
  | { ok: false; result: DossierAccessLogParams['result']; sealId: string | null }

/**
 * Pipeline único token → tokenHash → qr → seal → equipamento, com a precedência de
 * acesso (D2/api-contract §10.6). A rota principal e a rota da foto usam a MESMA
 * resolução para nunca divergirem na autorização.
 */
async function resolveDossier(reader: OracleAppReader, token: string): Promise<DossierResolution> {
  if (!token || token.length < 20) return { ok: false, result: 'NOT_FOUND', sealId: null }
  const qr = await reader.getQrTokenByHash(tokenHash(token))
  const seal = qr ? await reader.getSeal(qr.sealId) : null
  if (!seal) return { ok: false, result: 'NOT_FOUND', sealId: null }
  if (seal.status === 'DRAFT') return { ok: false, result: 'NOT_FOUND', sealId: seal.id }
  if (seal.status === 'REVOKED') return { ok: false, result: 'REVOKED', sealId: seal.id }
  if (seal.status === 'ACTIVE' && qr && !qr.active) return { ok: false, result: 'NOT_FOUND', sealId: seal.id }
  const equipment = await reader.getEquipment(seal.equipmentId)
  if (!equipment) return { ok: false, result: 'NOT_FOUND', sealId: seal.id }
  return { ok: true, seal, equipment }
}

/** `true` só quando há LATERAL_VIEW pública; leitor sem essa consulta serve sem foto. */
async function hasLateralEvidence(reader: OracleAppReader, equipmentId: string): Promise<boolean> {
  if (typeof reader.getLatestLateralEvidence !== 'function') return false
  return (await reader.getLatestLateralEvidence(equipmentId)) != null
}

dossierRouter.get(
  '/public/dossiers/:token',
  antiAbuseHeaders,
  rateLimit({ windowMs: 60 * 1000, max: 10, key: (req) => clientIp(req) }),
  (async (req, res) => {
    const token = paramString(req, 'token')
    const th = tokenHash(token ?? '')
    const ip = clientIp(req)
    const ua = req.headers['user-agent']

    // Oracle First (ADR-0005): dossiê lê FR_* e grava FR_DOSSIER_ACCESS_LOGS.
    const reader = new OracleAppReader()
    const store = new OracleAppStore()
    const logAccessOracle = async (result: DossierAccessLogParams['result'], sealId: string | null): Promise<void> => {
      try {
        await store.withTransaction(async (tx) => {
          await store.writeDossierAccessLog(tx, { sealId, tokenHash: th, ipHash: hashIp(ip), userAgent: ua, result })
        })
      } catch (err) {
        // Log de acesso nunca derruba a resposta do dossiê.
        console.error('[dossier] falha ao registrar acesso (oracle)', err)
      }
    }

    // Precedência de acesso (D2) — api-contract §10.6, matriz de estados.
    const resolution = await resolveDossier(reader, token ?? '')
    if (!resolution.ok) {
      await logAccessOracle(resolution.result, resolution.sealId)
      throw ApiErrors.notFound('Dossiê não encontrado')
    }
    const { seal, equipment: equipmentRow } = resolution

    const profile = equipmentRow.currentProfileId ? await reader.getProfile(equipmentRow.currentProfileId) : null
    const historyRows = await reader.listTerminalInspections(seal.equipmentId, 10)
    // B-1: a foto acompanha só selo vigente (ACTIVE) e algum LATERAL_VIEW; expirado/substituído não a anuncia.
    const photoAvailable = seal.status === 'ACTIVE' && (await hasLateralEvidence(reader, equipmentRow.id))

    // Um único log por acesso: EXPIRED distinto de SERVED; SUPERSEDED conta como SERVED.
    await logAccessOracle(seal.status === 'EXPIRED' ? 'EXPIRED' : 'SERVED', seal.id)

    res.status(200).json(
      serializeDossier({
        equipment: {
          make: equipmentRow.make,
          model: equipmentRow.model,
          fabricationYear: equipmentRow.fabricationYear,
          totalOperatingHours: equipmentRow.totalOperatingHours != null ? Number(equipmentRow.totalOperatingHours) : null,
        },
        profile: profile
          ? {
              assetScore: profile.assetScore,
              assetClassification: profile.assetClassification,
              trend: profile.trend,
              verdictJson: profile.verdictJson as EquipmentProfileVerdict,
            }
          : null,
        seal: { status: seal.status as SealStatus, reason: sealReasonFor(seal.status as SealStatus), validUntil: seal.validUntil ?? undefined },
        inspections: historyRows.map(({ inspection, snapshot }) => ({
          occurredAt: inspection.occurredAt,
          operationMode: inspection.operationMode ?? 'CAMPO',
          classification: snapshot.classification,
          riskScore: snapshot.riskScore,
          sealDecision: inspection.status === 'APPROVED_SEAL' ? 'APPROVED_SEAL' : inspection.status,
        })),
        photoAvailable,
      }),
    )
  }),
)

// GET /api/public/dossiers/:token/photo — bytes da LATERAL_VIEW mais recente (B-1).
// Mesma resolução token→seal→equipamento; a resposta é 404 genérico quando não há foto.
dossierRouter.get(
  '/public/dossiers/:token/photo',
  antiAbuseHeaders,
  rateLimit({ windowMs: 60 * 1000, max: 10, key: (req) => clientIp(req) }),
  (async (req, res) => {
    const reader = new OracleAppReader()
    const resolution = await resolveDossier(reader, paramString(req, 'token') ?? '')
    // A foto acompanha apenas selo vigente (ACTIVE); expirado/substituído serve 404 genérico.
    if (!resolution.ok || resolution.seal.status !== 'ACTIVE') throw ApiErrors.notFound('Dossiê não encontrado')

    const evidence = await reader.getLatestLateralEvidence(resolution.equipment.id)
    if (!evidence) throw ApiErrors.notFound('Dossiê não encontrado')

    // Mesma chave usada pelo evidenceRouter (`evidence/{id}.{ext}`).
    const key = `evidence/${evidence.id}.${extFromContentType(evidence.contentType)}`
    const object = await getStorageClient().readBytes({ key })
    if (!object) throw ApiErrors.notFound('Dossiê não encontrado')

    res.setHeader('Content-Type', object.contentType || evidence.contentType || 'image/jpeg')
    res.setHeader('Content-Length', String(object.bytes.length))
    // O helmet define `Cross-Origin-Resource-Policy: same-origin` por padrão, o que
    // BLOQUEIA o <img> do frontend (127.0.0.1:5177 → localhost:4000). Mesmo motivo
    // e mesma postura do `/dev-storage` (dev) e do S3/CloudFront (prod): a imagem do
    // dossiê é servida cross-origin, então o CORP precisa ser `cross-origin`.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.status(200).end(object.bytes)
  }),
)

// GET /api/public-key — chave pública Ed25519 (JWKS). D5 dev-mode: quando
// SEAL_SIGNING_PRIVATE_KEY está configurada, serve a chave; sem ela, { keys: [] }.
dossierRouter.get('/public-key', antiAbuseHeaders, ((_req, res) => {
  res.status(200).json(getPublicJwks())
}))

export { DOSSIER_DISCLAIMER }
