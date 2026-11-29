/**
 * AppShell.tsx — layout responsivo do shell.
 *
 * - Desktop (≥1280px): SideRail 250px + Header ctx-bar.
 * - Compacto/tablet (≥768px): rail de ícones 72px + Header ctx-bar.
 * - Mobile (<768px): MobileTopBar + BottomNav com FAB.
 * - Deslogado: shell mínimo (Header minimal + main centrado) para a Landing.
 * - Autenticado sem role: manda para o onboarding (ADR-0006), onde o estado real
 *   da conta é decidido pelo servidor. Nunca infere acesso por lista vazia.
 *
 * Transição de rota é feita pelo `Reveal` de cada página (sem AnimatePresence).
 */
import { useAuth, useUser } from '@clerk/react'
import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Header } from '../Header'
import { BottomNav } from './BottomNav'
import { FarmProvider } from './FarmContext'
import { MobileTopBar } from './MobileTopBar'
import { navForRole } from './nav-config'
import { SideRail } from './SideRail'

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-6 text-ink-muted">
      <span className="inline-flex items-center gap-3">
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent"
        />
        Carregando…
      </span>
    </div>
  )
}

export function AppShell() {
  const location = useLocation()
  const { isLoaded, isSignedIn } = useAuth()
  const { user } = useUser()
  const role = user?.publicMetadata?.role
  const nav = navForRole(role)
  const mainMaxWidth =
    location.pathname === '/reviewer' || location.pathname === '/analises' || location.pathname === '/portfolio'
      ? 'max-w-[1440px]'
      : 'max-w-[1200px]'
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('sompo.shell.rail') === 'collapsed'
    } catch {
      return false
    }
  })

  useEffect(() => {
    try {
      window.localStorage.setItem('sompo.shell.rail', railCollapsed ? 'collapsed' : 'expanded')
    } catch {
      // Preferir uma sessão funcional quando o navegador bloqueia storage.
    }
  }, [railCollapsed])

  const shellGrid = railCollapsed
    ? 'md:grid-cols-[72px_minmax(0,1fr)]'
    : 'md:grid-cols-[72px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)]'

  // Sobe para o topo a cada navegação. Se uma rota traz um hash explícito,
  // rola até o elemento âncora em vez do topo, sem scroll top.
  useEffect(() => {
    if (location.hash) {
      const el = document.getElementById(location.hash.slice(1))
      if (el) {
        el.scrollIntoView({ behavior: 'instant', block: 'start' })
        return
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [location.pathname, location.hash])

  if (!isLoaded) return <LoadingScreen />

  if (!isSignedIn) {
    return (
      <div className="flex min-h-screen flex-col">
        <Header minimal />
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-6 pb-24 pt-10">
          <Outlet />
        </main>
      </div>
    )
  }

  if (!nav) {
    // Autenticado sem role: o onboarding resolve (cria org, pede papel, etc.).
    // `user` ainda nulo significa metadata carregando; não redireciona no escuro.
    if (!user) return <LoadingScreen />
    return <Navigate to="/onboarding" replace />
  }

  return (
    <FarmProvider>
      <div className={`min-h-screen transition-[grid-template-columns] duration-300 ease-brand md:grid ${shellGrid}`}>
        <SideRail
          nav={nav}
          collapsed={railCollapsed}
          onToggle={() => setRailCollapsed((current) => !current)}
        />
        <div className="flex min-w-0 flex-col">
          <Header />
          <MobileTopBar nav={nav} />
          <main className={`mx-auto w-full ${mainMaxWidth} flex-1 px-4 pb-28 pt-6 md:px-5 md:pb-24 md:pt-7 xl:px-8`}>
            <Outlet />
          </main>
        </div>
        <BottomNav nav={nav} />
      </div>
    </FarmProvider>
  )
}
