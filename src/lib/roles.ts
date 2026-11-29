// Roles do produto (S04: resolvidas de claims assinados no JWT de sessão do Clerk).
// No scaffold, o claim ainda não está configurado — RequireRole usa sessionClaims?.role
// como stub; a configuração real do claim é parte do slice S04.
//
// S04 best-effort: `hasRole` lê `user.publicMetadata.role` (metadata pública do Clerk).
// O backend valida de verdade via claim assinado (`server` resolve `req.auth.role`);
// aqui é só um atalho de UX para roteamento/UI, NUNCA autorização.

export const ROLES = {
  RURAL_USER: 'RURAL_USER',
  FIELD_OPERATOR: 'FIELD_OPERATOR',
  SOMPO_REVIEWER: 'SOMPO_REVIEWER',
  DATA_ADMIN_DEMO: 'DATA_ADMIN_DEMO',
} as const

export type Role = (typeof ROLES)[keyof typeof ROLES]

/** Tipa `user.publicMetadata.role` para quem consome `useUser().user` (Clerk). */
declare global {
  interface UserPublicMetadata {
    role?: Role
  }
}

/** Estrutura mínima do objeto `user` do Clerk necessária para `hasRole`. */
export interface RoleCarrier {
  publicMetadata?: { role?: unknown } | null
}

/**
 * Retorna `true` se o usuário carrega a role em `publicMetadata.role`.
 * Best-effort (S04): se a metadata ainda não foi propagada, devolve `false`.
 */
export function hasRole(user: RoleCarrier | null | undefined, role: Role): boolean {
  return user?.publicMetadata?.role === role
}
