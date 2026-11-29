/**
 * onboarding.ts — onboarding autosserviço do produtor e fila de papéis (ADR-0006).
 *
 * Rotas de SESSÃO (Clerk), sem exigir role no claim — o usuário novo ainda não tem
 * claim. O claim é SEMPRE escrito server-side (nunca autoatribuído pelo cliente).
 *
 * - GET  /api/onboarding/status        → estado do onboarding + org FARM + pedido pendente.
 * - POST /api/onboarding/bootstrap     → idempotente: org FARM + membership OWNER + claim RURAL_USER.
 * - POST /api/onboarding/role-requests → abre pedido PENDING (papéis não-produtor).
 *
 * Oracle First (ADR-0005): leitura/escrita em FR_* via reader/store.
 */

import { Router, type Request } from 'express'
import { getAuth } from '@clerk/express'

import { sessionAuthed, type SessionHandler } from '../lib/http'
import { parseBody, onboardingBootstrapSchema, roleRequestCreateSchema } from '../lib/validation'
import { roleFromClaims } from '../middleware/requireRole'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import type { RequestableRole, Role } from '../types/contracts'
import { OracleAppReader, type OracleUser } from '../lib/oracle-app-reader'
import { OracleAppStore, isOracleUniqueViolation } from '../lib/oracle-app-store'
import { clerkAdmin } from '../lib/clerk-admin'

export const onboardingRouter = Router()

export type OnboardingState = 'NEEDS_ROLE' | 'AWAITING_ROLE_APPROVAL' | 'NEEDS_FARM' | 'READY'

/** Identidade da sessão Clerk: `clerkId` obrigatório + claim de role (pode ser null). */
function claimIdentity(req: Request): { clerkId: string; role: Role | null } {
  const auth = getAuth(req)
  if (!auth.userId) throw ApiErrors.unauthorized('Sessão sem identidade Clerk', { requestId: req.requestId })
  return {
    clerkId: auth.userId,
    role: roleFromClaims(auth.sessionClaims as Record<string, unknown> | undefined),
  }
}

/**
 * Garante o espelho em FR_USERS (backfill quando o webhook do Clerk atrasa).
 * Reutilizado por bootstrap e pelo pedido de papel.
 */
async function ensureMirroredUser(
  reader: OracleAppReader,
  store: OracleAppStore,
  clerkId: string,
  requestId: string,
): Promise<OracleUser> {
  const existing = await reader.resolveUser(clerkId)
  if (existing) return existing

  const profile = await clerkAdmin.getUserProfile(clerkId)
  if (!profile) {
    throw ApiErrors.internal(
      'Não foi possível confirmar seu cadastro agora. Tente novamente em instantes.',
      { requestId },
    )
  }

  const userId = uuidv7()
  await store.withTransaction(async (tx) => {
    await store.upsertUser(tx, {
      id: userId,
      clerkId,
      email: profile.email,
      name: profile.name,
      role: profile.role ?? 'RURAL_USER',
    })
  })

  const mirrored = await reader.resolveUser(clerkId)
  if (!mirrored) {
    throw ApiErrors.internal('Usuário espelhado, mas não localizado após o backfill', { requestId })
  }
  return mirrored
}

/** Primeira org FARM ACTIVE do usuário (fonte da org do produtor). */
async function findFarmOrg(reader: OracleAppReader, orgIds: string[]): Promise<{ id: string; name: string } | null> {
  for (const orgId of orgIds) {
    const org = await reader.getOrganization(orgId)
    if (org && org.type === 'FARM' && org.status === 'ACTIVE') return { id: org.id, name: org.name }
  }
  return null
}

// ---------------------------------------------------------------------------
// GET /api/onboarding/status
// ---------------------------------------------------------------------------

export const onboardingStatusHandler: SessionHandler = async (req, res) => {
  const { clerkId, role } = claimIdentity(req)
  const reader = new OracleAppReader()
  const user = await reader.resolveUser(clerkId)

  const pending = user ? await reader.getPendingRoleRequest(user.id) : null
  const farmIds = user ? await reader.listFarmIdsByOrganizations(user.orgIds) : []
  const farmsCount = farmIds.length

  let state: OnboardingState
  if (role == null) {
    state = pending ? 'AWAITING_ROLE_APPROVAL' : 'NEEDS_ROLE'
  } else if (role === 'RURAL_USER') {
    state = farmsCount > 0 ? 'READY' : 'NEEDS_FARM'
  } else {
    state = 'READY'
  }

  const farmOrg = user ? await findFarmOrg(reader, user.orgIds) : null

  res.status(200).json({
    state,
    role,
    organizationId: farmOrg?.id ?? null,
    organizationName: farmOrg?.name ?? null,
    farmsCount,
    pendingRoleRequest: pending
      ? { id: pending.id, requestedRole: pending.requestedRole, requestedAt: pending.requestedAt.toISOString(), note: pending.note }
      : null,
  })
}

// ---------------------------------------------------------------------------
// POST /api/onboarding/bootstrap
// ---------------------------------------------------------------------------

export const onboardingBootstrapHandler: SessionHandler = async (req, res) => {
  const { clerkId, role } = claimIdentity(req)
  const body = parseBody(onboardingBootstrapSchema, req.body, req.requestId)

  if (role != null && role !== 'RURAL_USER') {
    throw ApiErrors.stateConflict(
      'Sua conta já possui um papel atribuído; o onboarding de produtor não se aplica a este acesso.',
      [{ field: 'role', issue: 'claim existente diferente de RURAL_USER' }],
      { requestId: req.requestId },
    )
  }

  const reader = new OracleAppReader()
  const store = new OracleAppStore()
  const user = await ensureMirroredUser(reader, store, clerkId, req.requestId)

  // Serializa por usuário (lock da linha do espelho) e decide DENTRO da transação:
  // duas abas concorrentes não criam duas orgs FARM. Replay responde a mesma org.
  const { organization, created } = await store.withTransaction(async (tx) => {
    await store.lockUserForUpdate(tx, user.id)
    const existing = await store.findOwnedFarmOrg(tx, user.id)
    if (existing) {
      return { organization: existing, created: false }
    }

    const orgId = uuidv7()
    const membershipId = uuidv7()
    const name = (body.organizationName?.trim() || `Fazendas de ${user.name}`).slice(0, 255)

    await store.createOrganization(tx, { id: orgId, type: 'FARM', name, cnpj: null, status: 'ACTIVE' })
    await store.addMembership(tx, {
      id: membershipId,
      organizationId: orgId,
      userId: user.id,
      role: 'OWNER',
      status: 'ACTIVE',
    })
    await store.writeAudit(tx, {
      entityType: 'organizations',
      entityId: orgId,
      actorId: user.id,
      action: 'CREATE',
      after: { type: 'FARM', name, cnpj: null, source: 'onboarding-bootstrap' },
      requestId: req.requestId,
    })

    return { organization: { id: orgId, name }, created: true }
  })

  // Claim escrito server-side e SÓ quando ausente. Falha do Clerk é recuperável:
  // a org já existe e o replay reescreve o claim.
  if (role == null) {
    try {
      await clerkAdmin.setUserRole(clerkId, 'RURAL_USER')
    } catch (err) {
      throw ApiErrors.internal(
        'Sua fazenda foi criada, mas não foi possível ativar seu acesso agora. Tente novamente — repetir a operação é seguro.',
        { requestId: req.requestId, cause: err },
      )
    }
  }

  res.status(created ? 201 : 200).json({
    organizationId: organization.id,
    organizationName: organization.name,
    created,
    role: 'RURAL_USER',
  })
}

// ---------------------------------------------------------------------------
// POST /api/onboarding/role-requests
// ---------------------------------------------------------------------------

export const onboardingRoleRequestHandler: SessionHandler = async (req, res) => {
  const { clerkId, role } = claimIdentity(req)
  const body = parseBody(roleRequestCreateSchema, req.body, req.requestId)

  if (role != null) {
    throw ApiErrors.stateConflict(
      'Sua conta já possui um papel atribuído; não é possível abrir um pedido.',
      [{ field: 'requestedRole', issue: 'claim existente' }],
      { requestId: req.requestId },
    )
  }

  const reader = new OracleAppReader()
  const store = new OracleAppStore()
  const user = await ensureMirroredUser(reader, store, clerkId, req.requestId)

  // Replay: já existe um PENDING do usuário.
  const existing = await reader.getPendingRoleRequest(user.id)
  if (existing) {
    res.status(200).json({
      id: existing.id,
      requestedRole: existing.requestedRole,
      status: 'PENDING',
      requestedAt: existing.requestedAt.toISOString(),
      created: false,
    })
    return
  }

  const id = uuidv7()
  const requestedRole = body.requestedRole as RequestableRole
  try {
    await store.withTransaction(async (tx) => {
      await store.createRoleRequest(tx, { id, userId: user.id, clerkId, requestedRole, note: body.note ?? null })
    })
  } catch (err) {
    // Corrida no índice funcional único (um PENDING por usuário): devolve o existente.
    if (!isOracleUniqueViolation(err)) throw err
    const replay = await reader.getPendingRoleRequest(user.id)
    if (!replay) throw ApiErrors.internal('Pedido concorrente não localizado após conflito', { requestId: req.requestId })
    res.status(200).json({
      id: replay.id,
      requestedRole: replay.requestedRole,
      status: 'PENDING',
      requestedAt: replay.requestedAt.toISOString(),
      created: false,
    })
    return
  }

  res.status(201).json({
    id,
    requestedRole,
    status: 'PENDING',
    requestedAt: new Date().toISOString(),
    created: true,
  })
}

onboardingRouter.get('/status', ...sessionAuthed(onboardingStatusHandler))
onboardingRouter.post('/bootstrap', ...sessionAuthed(onboardingBootstrapHandler))
onboardingRouter.post('/role-requests', ...sessionAuthed(onboardingRoleRequestHandler))
