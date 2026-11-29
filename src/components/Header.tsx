/**
 * Header.tsx — shell do app (marca Sompo + divisor vermelho).
 *
 * Duas variantes:
 * - `minimal` → brand SOMPO + tema + SignIn/SignUp (usado pela Landing, assinado fora).
 * - default   → ctx-bar desktop (crumb role/visão + busca do produtor + tema + conta).
 *   O mobile usa o MobileTopBar (src/components/shell/MobileTopBar.tsx).
 */
import { Show, SignInButton, SignUpButton, useUser } from '@clerk/react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { SHELL } from '../lib/copy'
import { useFarm } from './shell/FarmContext'
import { currentNavItem, navForRole } from './shell/nav-config'
import { UserMenu } from './shell/UserMenu'
import { Icon } from './ui/Icon'
import { ThemeToggle } from './ui/ThemeToggle'

export function Header({ minimal = false }: { minimal?: boolean }) {
  if (minimal) return <HeaderMinimal />
  return <HeaderContextBar />
}

function HeaderMinimal() {
  return (
    <header className="sticky top-0 z-40 bg-surface print:hidden">
      <div className="mx-auto flex max-w-[1200px] items-center gap-6 px-6 py-3.5">
        <Link
          to="/"
          className="inline-flex items-center gap-2.5"
          aria-label="Sompo, início"
        >
          <img
            src="/assets/sompo-mark.png"
            alt=""
            aria-hidden="true"
            className="h-10 w-10 shrink-0"
          />
          <span className="text-[16px] font-bold uppercase tracking-[0.04em] text-ink">
            SOMPO
          </span>
        </Link>

        <div className="ml-auto flex items-center gap-3">
          <ThemeToggle />
          <Show when="signed-out">
            <SignInButton mode="modal" />
            <SignUpButton mode="modal" />
          </Show>
          <Show when="signed-in">
            <UserMenu />
          </Show>
        </div>
      </div>
      <div className="h-[3px] bg-gradient-to-r from-brand-site via-brand-site to-brand-soft" />
    </header>
  )
}

function HeaderContextBar() {
  const { user } = useUser()
  const role = user?.publicMetadata?.role
  const nav = navForRole(role)
  const location = useLocation()
  const navigate = useNavigate()
  const current = nav ? currentNavItem(nav, location.pathname, location.hash) : null
  const { viewFarmLabel } = useFarm()

  return (
    <header className="sticky top-0 z-40 hidden border-b border-line bg-canvas/85 backdrop-blur md:block">
      <div className="flex items-center gap-3 px-5 py-3 xl:gap-4 xl:px-8">
        <div className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold text-ink-muted">
          {nav && (
            <>
              <span className="shrink-0">{nav.label}</span>
              {current && (
                <>
                  <Icon name="chevron_right" className="shrink-0 text-[15px] text-ink-soft" />
                  <b className="truncate text-ink">{current.label}</b>
                </>
              )}
            </>
          )}
          {viewFarmLabel && (
            <span className="ml-2 hidden shrink-0 truncate text-[12px] font-bold text-ink-soft xl:inline">
              {viewFarmLabel}
            </span>
          )}
        </div>

        {role === 'RURAL_USER' && (
          <form
            className="ml-auto"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              navigate('/fleet')
            }}
          >
            <label className="flex h-9 w-[230px] items-center gap-2 rounded-[10px] border border-line bg-surface px-3 transition hover:border-line-strong focus-within:border-brand focus-within:ring-4 focus-within:ring-brand-soft">
              <Icon name="search" className="shrink-0 text-[16px] text-ink-soft" />
              <input
                type="search"
                placeholder={SHELL.buscarEquipamento}
                aria-label={SHELL.buscarEquipamento}
                className="w-full bg-transparent text-[13px] font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
              />
            </label>
          </form>
        )}

        <div className="flex shrink-0 items-center gap-3">
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
