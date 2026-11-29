/**
 * webhooks.ts — sincronização de usuários via webhook do Clerk (S04).
 *
 * POST /api/webhooks/clerk
 * - Autenticação: assinatura Svix (`svix-id`, `svix-timestamp`, `svix-signature`)
 *   verificada com `CLERK_WEBHOOK_SIGNING_SECRET` (whsec_…). Rota pública (server-to-server;
 *   o webhook NÃO carrega JWT de sessão — a confiança é a assinatura Svix).
 * - O body deve ser o RAW (não o JSON re-emitido): o HMAC assina os bytes originais.
 *   O `app.ts` captura `req.rawBody` no `verify` do express.json para este path.
 * - Eventos: `user.created`/`user.updated` → upsert em `FR_USERS` (role espelho do claim
 *   `public_metadata.role`, default RURAL_USER); `user.deleted` → desativa. Demais → ack 200.
 * - `FR_USERS` é espelho (autoridade = Clerk); `requireRole` lê o claim assinado, não a tabela.
 *
 * Oracle First (S9 / ADR-0005): escrita via OracleAppStore (MERGE por clerk_id).
 */

import type { Request } from 'express'
import { Router } from 'express'
import { Webhook } from 'svix'

import { uuidv7 } from '../lib/uuid'
import { OracleAppStore } from '../lib/oracle-app-store'
import type { Role } from '../types/contracts'

const VALID_ROLES: readonly Role[] = ['RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'FIELD_OPERATOR']
const DEFAULT_ROLE = 'RURAL_USER'

/** Request do webhook: `rawBody` preenchido pelo `verify` do express.json (app.ts). */
interface RawBodyRequest extends Request {
  rawBody?: Buffer
}

interface ClerkUserEventData {
  id?: string
  first_name?: string | null
  last_name?: string | null
  primary_email_address_id?: string | null
  email_addresses?: Array<{ id: string; email_address: string }>
  public_metadata?: Record<string, unknown>
}

function normalizeRole(value: unknown): Role {
  return typeof value === 'string' && (VALID_ROLES as readonly string[]).includes(value) ? (value as Role) : DEFAULT_ROLE
}

/** Extrai o e-mail primário (ou o primeiro) do payload do Clerk. */
function primaryEmail(data: ClerkUserEventData): string | null {
  const primary = data.email_addresses?.find((e) => e.id === data.primary_email_address_id)
  return primary?.email_address ?? data.email_addresses?.[0]?.email_address ?? null
}

export const webhooksRouter = Router()

webhooksRouter.post('/clerk', async (req, res) => {
  const secret = process.env.CLERK_WEBHOOK_SIGNING_SECRET
  if (!secret) {
    // Sem segredo configurado não dá para confiar no evento → 503 faz o Svix re-tentar.
    console.error('[webhook] CLERK_WEBHOOK_SIGNING_SECRET não configurado — ignorando evento')
    return res.status(503).json({ ok: false, message: 'Webhook não configurado (secret ausente)' })
  }

  // 1. Verifica a assinatura Svix sobre o body BRUTO.
  const rawBody = (req as RawBodyRequest).rawBody
  if (!rawBody) {
    return res.status(400).json({ ok: false, message: 'Body bruto não capturado (configuração do express.json)' })
  }
  let payload: { type?: string; data?: ClerkUserEventData }
  try {
    const wh = new Webhook(secret)
    payload = wh.verify(rawBody, {
      'svix-id': req.headers['svix-id'] as string,
      'svix-timestamp': req.headers['svix-timestamp'] as string,
      'svix-signature': req.headers['svix-signature'] as string,
    }) as { type?: string; data?: ClerkUserEventData }
  } catch {
    return res.status(400).json({ ok: false, message: 'Assinatura Svix inválida' })
  }

  const { type, data } = payload ?? {}

  try {
    if (type === 'user.created' || type === 'user.updated') {
      const clerkId = data?.id
      if (!clerkId) {
        return res.status(400).json({ ok: false, message: `Evento ${type} sem id` })
      }
      // E-mail é opcional: instâncias sem identificador de e-mail criam usuário por
      // username/social. O espelho aceita vazio (NULL no banco, sem colisão no UNIQUE).
      const email = data ? primaryEmail(data) : null
      const name = [data?.first_name, data?.last_name].filter(Boolean).join(' ').trim() || 'Usuário'
      const role = normalizeRole(data?.public_metadata?.role)

      const store = new OracleAppStore()
      await store.withTransaction(async (tx) => {
        await store.upsertUser(tx, { id: uuidv7(), clerkId, email: email ?? '', name, role, active: true })
      })

      return res.status(200).json({ ok: true, synced: type })
    }

    if (type === 'user.deleted') {
      const clerkId = data?.id
      if (clerkId) {
        const store = new OracleAppStore()
        await store.withTransaction(async (tx) => {
          await store.deactivateUser(tx, clerkId)
        })
      }
      return res.status(200).json({ ok: true, synced: type })
    }

    // Demais eventos (session.*, organization.*, email.*): ack sem efeito (Svix exige 2xx).
    return res.status(200).json({ ok: true, ignored: type ?? 'unknown' })
  } catch (err) {
    console.error('[webhook] falha ao sincronizar usuário:', err)
    return res.status(500).json({ ok: false, message: 'Falha ao sincronizar usuário' })
  }
})