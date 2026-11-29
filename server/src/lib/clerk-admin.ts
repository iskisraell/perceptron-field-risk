/**
 * clerk-admin.ts — wrapper server-side do SDK Clerk (ADR-0006).
 *
 * O claim de papel (`public_metadata.role`) é a autoridade de RBAC. Ele NUNCA é
 * escrito pelo cliente: o onboarding e a aprovação no console escrevem o claim
 * server-side. Este módulo isola o SDK (`clerkClient` de `@clerk/express`) para
 * que os testes mockem o wrapper, não o SDK.
 */

import { clerkClient } from '@clerk/express'

import type { Role } from '../types/contracts'

const VALID_ROLES: readonly Role[] = ['RURAL_USER', 'SOMPO_REVIEWER', 'DATA_ADMIN_DEMO', 'FIELD_OPERATOR']

export interface ClerkUserProfile {
  email: string
  name: string
  /** Claim atual (`public_metadata.role`); `null` quando ausente ou inválido. */
  role: Role | null
}

function normalizeRole(value: unknown): Role | null {
  return typeof value === 'string' && (VALID_ROLES as readonly string[]).includes(value) ? (value as Role) : null
}

export const clerkAdmin = {
  /** Perfil mínimo do usuário no Clerk (backfill do espelho quando o webhook atrasa). */
  async getUserProfile(clerkId: string): Promise<ClerkUserProfile | null> {
    try {
      const user = await clerkClient.users.getUser(clerkId)
      const email = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses?.[0]?.emailAddress ?? ''
      const name = (user.fullName ?? [user.firstName, user.lastName].filter(Boolean).join(' ')).trim() || 'Usuário'
      const role = normalizeRole((user.publicMetadata as Record<string, unknown> | undefined)?.role)
      return { email, name, role }
    } catch (err) {
      console.error(`[clerk-admin] falha ao buscar perfil de ${clerkId}`, err)
      return null
    }
  },

  /** Escreve o claim de papel no Clerk (merge de `public_metadata`). */
  async setUserRole(clerkId: string, role: Role): Promise<void> {
    await clerkClient.users.updateUserMetadata(clerkId, { publicMetadata: { role } })
  },
}
