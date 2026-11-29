import { useAuth, useUser } from '@clerk/react'
import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'

import { hasRole, type Role } from '../lib/roles'

// Guarda de rota (S04) — sessão + role.
// - Sem `roles` → qualquer usuário autenticado acessa (área geral).
// - Com `roles` → exige que `user.publicMetadata.role` esteja na lista.
// Autorização de verdade acontece no backend (`requireRole` lê o claim assinado no JWT);
// esta guarda é UX/roteamento — evita abrir a tela e tomar 403. `hasRole` é best-effort
// (metadata ainda não propagada → redireciona), nunca decide permissão sozinha.
export function RequireRole({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth()
  const { user } = useUser()

  if (!isLoaded)
    return (
      <div className="flex items-center justify-center px-6 py-16 text-ink-muted">
        <span className="inline-flex items-center gap-3">
          <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent" />
          Carregando…
        </span>
      </div>
    )
  if (!isSignedIn) return <Navigate to="/" replace />

  if (roles && roles.length > 0 && user && !roles.some((r) => hasRole(user, r))) {
    // Autenticado, mas sem a role exigida — volta pra home (não expõe a rota).
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
