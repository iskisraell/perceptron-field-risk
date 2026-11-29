/**
 * admin.ts — console técnico (DATA_ADMIN_DEMO) — api-contract §10.5.
 *
 * GET  /api/admin/overview              — stats + health de workers/fila.
 * GET  /api/admin/logs                  — audit_log filtrado e paginado.
 * POST /api/admin/evidence/:id/reprocess — devolve evidência FAILED/QUEUED à fila (S-C).
 * POST /api/admin/orgs                  — bootstrap de org (FARM/SOMPO) + membership OWNER.
 * GET  /api/admin/orgs                  — lista paginada de orgs com contagens (S16).
 * GET  /api/admin/orgs/:id              — detalhe: org + membros + farms (S16).
 * POST /api/admin/orgs/:id/members      — atribui usuário EXISTENTE à org (S16).
 * PATCH /api/admin/orgs/:id/members/:membershipId — role/status do membro (S16).
 * GET  /api/admin/users                 — busca usuários espelhados para o picker (S16).
 * POST /api/admin/reset                 — reset de sandbox — SOMENTE NODE_ENV !== 'production'.
 *
 * Oracle First (S9 / ADR-0005): tudo lê/escreve FR_* via reader/store.
 */

import { Router } from 'express'

import { authed, paramString, type AsyncHandler } from '../lib/http'
import {
  parseBody,
  parseQuery,
  adminCreateOrgSchema,
  adminAddMemberSchema,
  adminUpdateMemberSchema,
  adminLogsQuerySchema,
  adminOrgsListQuerySchema,
  adminUsersQuerySchema,
  adminSealsListQuerySchema,
  adminRoleRequestsQuerySchema,
  roleRequestDecideSchema,
} from '../lib/validation'
import { uuidv7 } from '../lib/uuid'
import { ApiErrors } from '../types/errors'
import type { EvidenceStatus, MembershipRole, MembershipStatus, Role } from '../types/contracts'
import { serializePage } from '../lib/serialize'
import { OracleAppReader } from '../lib/oracle-app-reader'
import { OracleAppStore } from '../lib/oracle-app-store'
import { clerkAdmin } from '../lib/clerk-admin'
import { getEvidenceQueue } from '../jobs/evidenceQueue'

export const adminRouter = Router()

/** Resumo textual do estado real da fila (o frontend exibe `evidenceAnalysis` como string). */
function evidenceQueueSummary(): string {
  const status = getEvidenceQueue().status()
  if (!status.enabled) return 'in-process-sync (worker off)'
  return `in-process (running=${status.running}, pending=${status.pending}, processed=${status.processed}, failed=${status.failed})`
}

function maskSerial(serial: string): string {
  if (serial.length <= 4) return '****'
  return `${serial.slice(0, 4)}****${serial.slice(-2)}`
}

// ---------------------------------------------------------------------------
// GET /api/admin/overview
// ---------------------------------------------------------------------------

adminRouter.get(
  '/overview',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const reader = new OracleAppReader()
    const [counts, evidenceByStatus] = await Promise.all([
      reader.countOverview(),
      reader.countEvidenceByStatus(),
    ])
    res.status(200).json({
      counts,
      evidenceByStatus,
      workers: {
        // Fila in-process (S6); BullMQ/Redis durável é F4.
        pipeline: 'in-process',
        evidenceAnalysis: evidenceQueueSummary(),
      },
      ts: new Date().toISOString(),
    })
  }),
)

// ---------------------------------------------------------------------------
// GET /api/admin/logs — audit_log filtrado
// ---------------------------------------------------------------------------

adminRouter.get(
  '/logs',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(adminLogsQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()
    const { rows, total } = await reader.listAuditLogs({
      entityType: query.entityType,
      entityId: query.entityId,
      actorId: query.actorId,
      action: query.action,
      page: query.page,
      pageSize: query.pageSize,
    })
    res.status(200).json(
      serializePage(
        rows.map((r) => ({
          id: r.id,
          entityType: r.entityType,
          entityId: r.entityId,
          actorId: r.actorId,
          action: r.action,
          requestId: r.requestId,
          occurredAt: r.occurredAt.toISOString(),
          after: r.after,
          before: r.before,
        })),
        query.page,
        query.pageSize,
        total,
      ),
    )
  }),
)

// ---------------------------------------------------------------------------
// POST /api/admin/evidence/:id/reprocess — re-enfileira evidência FAILED/QUEUED
// ---------------------------------------------------------------------------

/**
 * Devolve a evidência à fila de análise (FAILED/QUEUED → QUEUED, limpando o motivo).
 *
 * Com o worker ligado, re-enfileira de verdade e responde 202 `{ id, status: 'QUEUED' }`.
 * Com o gate desligado (demo/testes), mantém o caminho síncrono QUEUED→DONE e responde
 * `{ id, status: 'DONE' }` — honesto com o modo demo, onde não há worker consumindo a fila.
 * Estado diferente de FAILED/QUEUED não é reprocessável (409).
 */
export const reprocessEvidenceHandler: AsyncHandler = async (req, res) => {
  const id = paramString(req, 'id')
  const reader = new OracleAppReader()
  const ev = await reader.getEvidence(id)
  if (!ev) throw ApiErrors.notFound('Evidência não encontrada', { requestId: req.requestId })

  if (ev.status !== 'FAILED' && ev.status !== 'QUEUED') {
    throw ApiErrors.stateConflict(
      'Só é possível reprocessar evidência com status FAILED ou QUEUED',
      [{ field: 'status', issue: `status atual ${ev.status}` }],
      { requestId: req.requestId },
    )
  }

  const queue = getEvidenceQueue()
  const store = new OracleAppStore()
  const finalStatus: EvidenceStatus = queue.enabled ? 'QUEUED' : 'DONE'
  await store.withTransaction(async (tx) => {
    await store.reprocessEvidence(tx, ev.id)
    if (!queue.enabled) {
      await store.markEvidenceDone(tx, { id: ev.id, analyzedAt: new Date() })
    }
    await store.writeAudit(tx, {
      entityType: 'evidence_assets',
      entityId: ev.id,
      actorId: req.ctx.userId,
      action: 'UPDATE',
      after: { status: finalStatus, reprocess: true },
      requestId: req.requestId,
    })
  })

  if (queue.enabled) {
    queue.enqueue({ id: ev.id })
  }

  res.status(202).json({ id: ev.id, status: finalStatus })
}

adminRouter.post('/evidence/:id/reprocess', ...authed(['DATA_ADMIN_DEMO'], reprocessEvidenceHandler))

// ---------------------------------------------------------------------------
// POST /api/admin/orgs — bootstrap de org + membership OWNER
// ---------------------------------------------------------------------------

adminRouter.post(
  '/orgs',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(adminCreateOrgSchema, req.body, req.requestId)

    const reader = new OracleAppReader()
    const dup = await reader.getOrganizationByCnpj(body.cnpj)
    if (dup) {
      throw ApiErrors.stateConflict('CNPJ já cadastrado', [{ field: 'cnpj', issue: 'organizations.cnpj UNIQUE' }], { requestId: req.requestId })
    }

    const owner = body.ownerClerkId ? await reader.getUserByClerkId(body.ownerClerkId) : null

    const store = new OracleAppStore()
    const { orgId, membership } = await store.withTransaction(async (tx) => {
      const orgId = uuidv7()
      await store.createOrganization(tx, { id: orgId, type: body.type, name: body.name, cnpj: body.cnpj, status: 'ACTIVE' })

      let membership = null
      if (owner) {
        const memId = uuidv7()
        await store.addMembership(tx, { id: memId, organizationId: orgId, userId: owner.id, role: 'OWNER', status: 'ACTIVE' })
        membership = { id: memId }
      }
      return { orgId, membership }
    })

    await store.withTransaction(async (tx) => {
      await store.writeAudit(tx, {
        entityType: 'organizations',
        entityId: orgId,
        actorId: req.ctx.userId,
        action: 'CREATE',
        after: { type: body.type, name: body.name, cnpj: body.cnpj },
        requestId: req.requestId,
      })
    })

    res.status(201).json({
      id: orgId,
      type: body.type,
      name: body.name,
      cnpj: body.cnpj,
      status: 'ACTIVE',
      ownerMembershipId: membership?.id ?? null,
    })
  }),
)

// ---------------------------------------------------------------------------
// GET /api/admin/orgs — lista de organizações com contagens (S16, GH #17)
// ---------------------------------------------------------------------------

adminRouter.get(
  '/orgs',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(adminOrgsListQuerySchema, req.query, req.requestId)
    const reader = new OracleAppReader()
    const { rows, total } = await reader.listOrganizations({ type: query.type, page: query.page, pageSize: query.pageSize })
    res.status(200).json(
      serializePage(
        rows.map((o) => ({
          id: o.id,
          type: o.type,
          name: o.name,
          cnpj: o.cnpj,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
          counts: { farms: o.farmCount, equipment: o.equipmentCount, members: o.memberCount },
        })),
        query.page,
        query.pageSize,
        total,
      ),
    )
  }),
)

// ---------------------------------------------------------------------------
// GET /api/admin/orgs/:id — detalhe: org + membros + farms (S16)
// ---------------------------------------------------------------------------

adminRouter.get(
  '/orgs/:id',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const orgId = paramString(req, 'id')

    const reader = new OracleAppReader()
    const org = await reader.getOrganization(orgId)
    if (!org) throw ApiErrors.notFound('Organização não encontrada', { requestId: req.requestId })

    const [members, farmRows] = await Promise.all([reader.listMembershipsByOrg(orgId), reader.listFarmsByOrg(orgId)])

    res.status(200).json({
      id: org.id,
      type: org.type,
      name: org.name,
      cnpj: org.cnpj,
      status: org.status,
      createdAt: org.createdAt.toISOString(),
      members: members.map((m) => ({
        id: m.id,
        role: m.role,
        status: m.status,
        createdAt: m.createdAt.toISOString(),
        user: { id: m.userId, clerkId: m.clerkId, email: m.email, name: m.userName },
      })),
      farms: farmRows.map((f) => ({ id: f.id, name: f.name, city: f.city, uf: f.uf, active: f.active })),
    })
  }),
)

// ---------------------------------------------------------------------------
// POST /api/admin/orgs/:id/members — atribui usuário EXISTENTE à org (S16)
// ---------------------------------------------------------------------------

adminRouter.post(
  '/orgs/:id/members',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(adminAddMemberSchema, req.body, req.requestId)
    if (!body.userId && !body.email) {
      throw ApiErrors.validation('Informe userId ou email do usuário', [{ field: 'userId', issue: 'userId ou email é obrigatório' }], { requestId: req.requestId })
    }
    if (body.userId && body.email) {
      throw ApiErrors.validation('Informe apenas um de userId ou email', [{ field: 'email', issue: 'envie userId OU email, não ambos' }], { requestId: req.requestId })
    }

    const orgId = paramString(req, 'id')

    const reader = new OracleAppReader()
    const org = await reader.getOrganization(orgId)
    if (!org) throw ApiErrors.notFound('Organização não encontrada', { requestId: req.requestId })

    const user = body.userId ? await reader.getUserById(body.userId) : await reader.getUserByEmail((body.email ?? '').trim())
    if (!user || !user.active) {
      throw ApiErrors.notFound(
        'Usuário não encontrado — ele precisa fazer login ao menos uma vez antes de ser atribuído à organização (v1 sem convite por e-mail)',
        { requestId: req.requestId },
      )
    }

    const dup = await reader.getMembershipByOrgAndUser(orgId, user.id)
    if (dup && (dup.status === 'INVITED' || dup.status === 'ACTIVE')) {
      throw ApiErrors.stateConflict('Usuário já é membro desta organização', [{ field: 'userId', issue: 'membership ativa/convite já existe' }], { requestId: req.requestId })
    }

    const store = new OracleAppStore()
    // addMembership usa MERGE por (organization_id, user_id): re-ativar uma
    // membership REMOVED preserva o id original. Re-lê a linha persistida para
    // responder/auditar o id REAL (evita devolver um id fantasma).
    await store.withTransaction(async (tx) => {
      await store.addMembership(tx, { id: uuidv7(), organizationId: orgId, userId: user.id, role: body.role, status: 'ACTIVE' })
    })
    const actual = await reader.getMembershipByOrgAndUser(orgId, user.id)
    if (!actual) {
      throw ApiErrors.internal('Membership criada mas não localizada para auditoria', { requestId: req.requestId })
    }
    await store.withTransaction(async (tx) => {
      await store.writeAudit(tx, {
        entityType: 'organization_memberships',
        entityId: actual.id,
        actorId: req.ctx.userId,
        action: 'CREATE',
        after: { organizationId: orgId, userId: user.id, role: body.role, status: 'ACTIVE' },
        requestId: req.requestId,
      })
    })

    res.status(201).json({
      id: actual.id,
      organizationId: orgId,
      role: body.role,
      status: 'ACTIVE',
      createdAt: actual.createdAt.toISOString(),
      user: { id: user.id, clerkId: user.clerkId, email: user.email, name: user.name },
    })
  }),
)

// ---------------------------------------------------------------------------
// PATCH /api/admin/orgs/:id/members/:membershipId — role/status do membro (S16)
// ---------------------------------------------------------------------------

adminRouter.patch(
  '/orgs/:id/members/:membershipId',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const body = parseBody(adminUpdateMemberSchema, req.body, req.requestId)
    if (!body.role && !body.status) {
      throw ApiErrors.validation('Nada para atualizar', [{ field: 'role', issue: 'informe role e/ou status' }], { requestId: req.requestId })
    }

    const orgId = paramString(req, 'id')
    const membershipId = paramString(req, 'membershipId')

    const reader = new OracleAppReader()
    const mem = await reader.getMembershipById(membershipId, orgId)
    if (!mem || mem.status === 'REMOVED') {
      throw ApiErrors.notFound('Membership não encontrada', { requestId: req.requestId })
    }

    // Guarda: a organização mantém pelo menos um OWNER ativo.
    const losesOwner =
      mem.role === 'OWNER' &&
      mem.status === 'ACTIVE' &&
      ((body.role !== undefined && body.role !== 'OWNER') || (body.status !== undefined && body.status !== 'ACTIVE'))
    if (losesOwner) {
      const otherOwners = await reader.countActiveOwners(orgId, membershipId)
      if (otherOwners === 0) {
        throw ApiErrors.stateConflict(
          'A organização precisa de pelo menos um OWNER ativo',
          [{ field: 'status', issue: 'não é possível remover/rebaixar o único OWNER' }],
          { requestId: req.requestId },
        )
      }
    }

    const nextRole = (body.role ?? mem.role) as MembershipRole
    const nextStatus = (body.status ?? mem.status) as MembershipStatus

    const store = new OracleAppStore()
    await store.withTransaction(async (tx) => {
      await store.updateMembership(tx, { id: membershipId, role: nextRole, status: nextStatus })
      await store.writeAudit(tx, {
        entityType: 'organization_memberships',
        entityId: membershipId,
        actorId: req.ctx.userId,
        action: 'UPDATE',
        before: { role: mem.role, status: mem.status },
        after: { role: nextRole, status: nextStatus },
        requestId: req.requestId,
      })
    })

    res.status(200).json({ id: membershipId, organizationId: orgId, role: nextRole, status: nextStatus })
  }),
)

// ---------------------------------------------------------------------------
// GET /api/admin/users — busca usuários espelhados para o picker (S16)
// ---------------------------------------------------------------------------

adminRouter.get(
  '/users',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(adminUsersQuerySchema, req.query, req.requestId)

    const reader = new OracleAppReader()
    const { rows, total } = await reader.searchUsers({ q: query.q, page: query.page, pageSize: query.pageSize })
    res.status(200).json(
      serializePage(
        rows.map((u) => ({
          id: u.id,
          clerkId: u.clerkId,
          email: u.email,
          name: u.name,
          platformRole: u.role,
          active: u.active,
          createdAt: u.createdAt.toISOString(),
        })),
        query.page,
        query.pageSize,
        total,
      ),
    )
  }),
)

// ---------------------------------------------------------------------------
// GET /api/admin/seals — lista selos com equipment (make/model) p/ o console revogar (Fase 2)
// ---------------------------------------------------------------------------

adminRouter.get(
  '/seals',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(adminSealsListQuerySchema, req.query, req.requestId)

    const reader = new OracleAppReader()
    const { rows, total } = await reader.listSealsWithEquipment({ status: query.status, page: query.page, pageSize: query.pageSize })
    res.status(200).json(
      serializePage(
        rows.map(({ seal, equipment }) => ({
          id: seal.id,
          equipment: {
            id: equipment.id,
            make: equipment.make,
            model: equipment.model,
            serialMasked: maskSerial(equipment.serialNumber),
          },
          status: seal.status,
          issuedBy: seal.issuedBy,
          emittedAt: seal.emittedAt?.toISOString() ?? null,
          validUntil: seal.validUntil?.toISOString() ?? null,
          revocationReason: seal.revocationReason ?? null,
          revokedAt: seal.revokedAt?.toISOString() ?? null,
          revokedBy: seal.revokedBy ?? null,
        })),
        query.page,
        query.pageSize,
        total,
      ),
    )
  }),
)

// ---------------------------------------------------------------------------
// Fila de solicitações de papel (ADR-0006 / onboarding autosserviço)
// ---------------------------------------------------------------------------

/** GET /api/admin/role-requests — fila paginada (join FR_USERS), status default PENDING. */
export const listRoleRequestsHandler: AsyncHandler = async (req, res) => {
  const query = parseQuery(adminRoleRequestsQuerySchema, req.query, req.requestId)
  const reader = new OracleAppReader()
  const { rows, total } = await reader.listRoleRequests({
    status: query.status === 'ALL' ? undefined : query.status,
    page: query.page,
    pageSize: query.pageSize,
  })

  res.status(200).json(
    serializePage(
      rows.map((r) => ({
        id: r.id,
        requestedRole: r.requestedRole,
        status: r.status,
        note: r.note,
        requestedAt: r.requestedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decidedBy: r.decidedBy,
        decisionNote: r.decisionNote,
        userId: r.userId,
        userName: r.userName,
        userEmail: r.userEmail,
        clerkId: r.clerkId,
      })),
      query.page,
      query.pageSize,
      total,
    ),
  )
}

adminRouter.get('/role-requests', ...authed(['DATA_ADMIN_DEMO'], listRoleRequestsHandler))

/**
 * POST /api/admin/role-requests/:id/decide — decide um pedido PENDING.
 * APPROVE escreve o claim no Clerk + espelha FR_USERS.ROLE; REJECT só marca com nota.
 */
export const decideRoleRequestHandler: AsyncHandler = async (req, res) => {
  const id = paramString(req, 'id')
  const body = parseBody(roleRequestDecideSchema, req.body, req.requestId)

  const reader = new OracleAppReader()
  const request = await reader.getRoleRequest(id)
  if (!request) throw ApiErrors.notFound('Solicitação de papel não encontrada', { requestId: req.requestId })
  if (request.status !== 'PENDING') {
    throw ApiErrors.stateConflict(
      'Solicitação já decidida',
      [{ field: 'status', issue: `status atual ${request.status}` }],
      { requestId: req.requestId },
    )
  }

  const requestedRole = request.requestedRole as Role
  const approving = body.decision === 'APPROVE'
  const previousUser = approving ? await reader.getUserById(request.userId) : null

  const decidedAt = new Date()
  const status = approving ? 'APPROVED' : 'REJECTED'

  // 1) Persiste a decisão com guarda `WHERE STATUS='PENDING'`: APPROVE × REJECT
  // concorrentes têm um único vencedor e o perdedor recebe 409 sem tocar o Clerk.
  const store = new OracleAppStore()
  await store.withTransaction(async (tx) => {
    const applied = await store.decideRoleRequest(tx, {
      id,
      status,
      decidedBy: req.ctx.userId,
      decisionNote: body.note ?? null,
      decidedAt,
    })
    if (!applied) {
      throw ApiErrors.stateConflict(
        'Solicitação já decidida',
        [{ field: 'status', issue: 'mudou enquanto era decidida' }],
        { requestId: req.requestId },
      )
    }
    if (approving) {
      await store.updateUserRole(tx, { clerkId: request.clerkId, role: requestedRole })
    }
    await store.writeAudit(tx, {
      entityType: 'role_request',
      entityId: id,
      actorId: req.ctx.userId,
      action: 'DECISION',
      before: { status: request.status, requestedRole: request.requestedRole },
      after: { status, decisionNote: body.note ?? null, clerkId: request.clerkId },
      requestId: req.requestId,
    })
  })

  // 2) Só então escreve o claim no Clerk. Se o provedor falhar, a decisão e o
  // espelho voltam para PENDING: a fila continua decidível e o retry é seguro.
  if (approving) {
    try {
      await clerkAdmin.setUserRole(request.clerkId, requestedRole)
    } catch (err) {
      await store
        .withTransaction(async (tx) => {
          await store.revertRoleRequestDecision(tx, id)
          if (previousUser) {
            await store.updateUserRole(tx, { clerkId: request.clerkId, role: previousUser.role as Role })
          }
          await store.writeAudit(tx, {
            entityType: 'role_request',
            entityId: id,
            actorId: req.ctx.userId,
            action: 'UPDATE',
            before: { status: 'APPROVED' },
            after: { status: 'PENDING', reason: 'clerk-write-failed' },
            requestId: req.requestId,
          })
        })
        .catch(() => undefined)
      throw ApiErrors.internal(
        'Falha ao escrever o papel no provedor de identidade. Tente novamente — a solicitação continua pendente.',
        { requestId: req.requestId, cause: err },
      )
    }
  }

  res.status(200).json({
    id,
    requestedRole: request.requestedRole,
    status,
    decidedAt: decidedAt.toISOString(),
    decidedBy: req.ctx.userId,
    decisionNote: body.note ?? null,
  })
}

adminRouter.post('/role-requests/:id/decide', ...authed(['DATA_ADMIN_DEMO'], decideRoleRequestHandler))

// ---------------------------------------------------------------------------
// POST /api/admin/reset — SOMENTE NODE_ENV !== 'production'
// ---------------------------------------------------------------------------

adminRouter.post(
  '/reset',
  ...authed(['DATA_ADMIN_DEMO'], async (req, res) => {
    if (process.env.NODE_ENV === 'production') {
      throw ApiErrors.notFound('Endpoint não montado em produção', { requestId: req.requestId })
    }

    const store = new OracleAppStore()
    await store.resetAppData()
    res.status(204).end()
  }),
)