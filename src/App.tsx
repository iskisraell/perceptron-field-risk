import { useAuth, useUser } from '@clerk/react'
import { lazy, Suspense, useLayoutEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/shell/AppShell'
import { homeForRole } from './components/shell/nav-config'
import { RequireRole } from './components/RequireRole'
import { setApiTokenProvider } from './lib/api'
import { ROLES } from './lib/roles'
import { Landing } from './pages/Landing'

const Admin = lazy(() => import('./pages/Admin').then(({ Admin: page }) => ({ default: page })))
const Analises = lazy(() => import('./pages/Analises').then(({ Analises: page }) => ({ default: page })))
const Dashboard = lazy(() => import('./pages/Dashboard').then(({ Dashboard: page }) => ({ default: page })))
const Fleet = lazy(() => import('./pages/Fleet').then(({ Fleet: page }) => ({ default: page })))
const Dossier = lazy(() => import('./pages/Dossier').then(({ Dossier: page }) => ({ default: page })))
const EquipmentProfile = lazy(() => import('./pages/EquipmentProfile').then(({ EquipmentProfile: page }) => ({ default: page })))
const Farms = lazy(() => import('./pages/Farms').then(({ Farms: page }) => ({ default: page })))
const History = lazy(() => import('./pages/History').then(({ History: page }) => ({ default: page })))
const InspectionDetail = lazy(() => import('./pages/InspectionDetail').then(({ InspectionDetail: page }) => ({ default: page })))
const Onboarding = lazy(() => import('./pages/Onboarding').then(({ Onboarding: page }) => ({ default: page })))
const Portfolio = lazy(() => import('./pages/Portfolio').then(({ Portfolio: page }) => ({ default: page })))
const Reviewer = lazy(() => import('./pages/Reviewer').then(({ Reviewer: page }) => ({ default: page })))
const Riscos = lazy(() => import('./pages/Riscos').then(({ Riscos: page }) => ({ default: page })))
const Settings = lazy(() => import('./pages/Settings').then(({ Settings: page }) => ({ default: page })))
const Turn = lazy(() => import('./pages/Turn').then(({ Turn: page }) => ({ default: page })))
const Wizard = lazy(() => import('./pages/Wizard').then(({ Wizard: page }) => ({ default: page })))

// Injeta o token de sessão do Clerk no apiClient (header `Authorization: Bearer`)
// no momento de cada chamada. Nunca persistimos o JWT: `getToken()` é resolvido
// por request (api-contract §3.1).
//
// Bootstrap/aprovação de papel escrevem o claim server-side; o token em cache pode
// ainda não carregá-lo. Se a metadata do Clerk já reflete o papel e o token não,
// forçamos um token novo (`skipCache`) — evita 403 fantasma após o onboarding.
function claimRoleFromToken(token: string): string | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      public_metadata?: { role?: unknown }
    }
    return typeof json.public_metadata?.role === 'string' ? json.public_metadata.role : null
  } catch {
    return null
  }
}

function ApiBootstrap() {
  const { getToken, isLoaded, isSignedIn } = useAuth()
  const { user } = useUser()
  const metadataRole = user?.publicMetadata?.role
  // Registra antes dos efeitos de carregamento das páginas. Com useEffect,
  // Reviewer/FarmContext podiam disparar o primeiro fetch sem Authorization.
  useLayoutEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setApiTokenProvider(null)
      return
    }
    // O backend autoriza por `sessionClaims.public_metadata.role`, configurado
    // no session token padrão do Clerk para as chamadas da API.
    // Fazemos um refresh apenas na primeira chamada após a sessão carregar.
    // As chamadas seguintes reutilizam o token em cache e compartilham uma
    // resolução em andamento, evitando uma ida ao Clerk para cada request.
    let didPrime = false
    let pending: Promise<string | null> | null = null
    setApiTokenProvider(() => {
      if (pending) return pending
      pending = getToken({ skipCache: !didPrime })
        .then(async (token) => {
          didPrime = true
          if (!token) return null
          if (metadataRole && claimRoleFromToken(token) !== metadataRole) {
            const fresh = await getToken({ skipCache: true })
            return fresh ?? token
          }
          return token
        })
        .finally(() => {
          pending = null
        })
      return pending
    })
  }, [getToken, isLoaded, isSignedIn, metadataRole])
  return null
}

function RouteLoading() {
  return (
    <div className="flex min-h-[240px] items-center justify-center px-6 text-ink-muted">
      <span className="inline-flex items-center gap-3">
        <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent" />
        Carregando…
      </span>
    </div>
  )
}

// Redirect pós-login em '/':
// - autenticado com role → home da role (produtor→/dashboard, analista→/reviewer, console→/admin).
// - autenticado sem role → onboarding (ADR-0006); o servidor decide o estado real da conta.
// - deslogado → Landing dentro do shell mínimo.
function HomeRedirect() {
  const { isSignedIn } = useAuth()
  const { user } = useUser()
  const role = user?.publicMetadata?.role

  if (isSignedIn) {
    const home = homeForRole(role)
    if (home) return <Navigate to={home} replace />
    return <Navigate to="/onboarding" replace />
  }
  return <Landing />
}

export default function App() {
  return (
    <>
      <ApiBootstrap />
      <Suspense fallback={<RouteLoading />}>
        <Routes>
          <Route element={<AppShell />}>
          <Route path="/" element={<HomeRedirect />} />
          <Route
            path="/dashboard"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <Dashboard />
              </RequireRole>
            }
          />

          {/* "Minhas fazendas" — visão executiva de todas as fazendas do produtor. */}
          <Route
            path="/farms"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <Farms />
              </RequireRole>
            }
          />

          {/* Visão operacional detalhada da frota — produtor vê a própria,
              operador as fazendas atribuídas, revisor a frota por cliente (S4). */}
          <Route
            path="/fleet"
            element={
              <RequireRole roles={[ROLES.RURAL_USER, ROLES.SOMPO_REVIEWER, ROLES.FIELD_OPERATOR]}>
                <Fleet />
              </RequireRole>
            }
          />

          {/* S05 — wizard de vistoria (RURAL_USER). */}
          <Route
            path="/wizard"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <Wizard />
              </RequireRole>
            }
          />

          {/* S2/S3/S4 — turno do operador de campo. */}
          <Route
            path="/turn"
            element={
              <RequireRole roles={[ROLES.FIELD_OPERATOR]}>
                <Turn />
              </RequireRole>
            }
          />

          {/* S11/S4b — perfil do equipamento (RURAL_USER · SOMPO_REVIEWER · FIELD_OPERATOR).
              O operador abre o perfil do ativo; a vistoria individual continua fora do
              escopo dele (ver /inspections/:id). */}
          <Route
            path="/equipment/:id"
            element={
              <RequireRole roles={[ROLES.RURAL_USER, ROLES.SOMPO_REVIEWER, ROLES.FIELD_OPERATOR]}>
                <EquipmentProfile />
              </RequireRole>
            }
          />

          {/* Paridade produtor/reviewer — detalhe da vistoria (dono ou assignment). */}
          <Route
            path="/inspections/:id"
            element={
              <RequireRole roles={[ROLES.RURAL_USER, ROLES.SOMPO_REVIEWER]}>
                <InspectionDetail />
              </RequireRole>
            }
          />

          {/* S11 — histórico de vistorias do operador (RURAL_USER). */}
          <Route
            path="/history"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <History />
              </RequireRole>
            }
          />

          {/* P0.4 — análises do cliente: calendário, histórico e vencimentos (RURAL_USER). */}
          <Route
            path="/analises"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <Analises />
              </RequireRole>
            }
          />

          {/* S8 — investigação de risco: registro auditável de alertas (RURAL_USER). */}
          <Route
            path="/riscos"
            element={
              <RequireRole roles={[ROLES.RURAL_USER]}>
                <Riscos />
              </RequireRole>
            }
          />

          {/* S13 — portfólio do revisor. */}
          <Route
            path="/reviewer"
            element={
              <RequireRole roles={[ROLES.SOMPO_REVIEWER]}>
                <Reviewer />
              </RequireRole>
            }
          />

          {/* P0.5 — portfólio do analista: agregação por farm + distribuição (SOMPO_REVIEWER). */}
          <Route
            path="/portfolio"
            element={
              <RequireRole roles={[ROLES.SOMPO_REVIEWER]}>
                <Portfolio />
              </RequireRole>
            }
          />

          {/* Console técnico (DATA_ADMIN_DEMO). */}
          <Route
            path="/admin"
            element={
              <RequireRole roles={[ROLES.DATA_ADMIN_DEMO]}>
                <Admin />
              </RequireRole>
            }
          />

          {/* Fase 1 — configuração global segmentada (produtor + console). */}
          <Route
            path="/settings"
            element={
              <RequireRole roles={[ROLES.RURAL_USER, ROLES.DATA_ADMIN_DEMO]}>
                <Settings />
              </RequireRole>
            }
          />
          </Route>

        {/* Dossiê público via QR — SEM Clerk gate, SEM Header/app (página isolada,
            api-contract §10.6). Consome `GET /api/public/dossiers/:token`. */}
          <Route path="/dossier/:token" element={<Dossier />} />

          {/* Onboarding autosserviço (ADR-0006) — fora do shell: qualquer sessão entra,
              inclusive quem ainda não tem role no claim. O estado vem do servidor. */}
          <Route
            path="/onboarding"
            element={
              <RequireRole>
                <Onboarding />
              </RequireRole>
            }
          />
        </Routes>
      </Suspense>
    </>
  )
}
