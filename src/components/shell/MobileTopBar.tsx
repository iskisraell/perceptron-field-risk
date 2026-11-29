/**
 * MobileTopBar.tsx — topo compacto (<768px).
 * Logo 32px + título da view + sub (fazenda atual · sync) + tema + avatar.
 */
import { useLocation } from 'react-router-dom'
import { SHELL } from '../../lib/copy'
import { ThemeToggle } from '../ui/ThemeToggle'
import { useFarm } from './FarmContext'
import { SyncWidget } from './SyncWidget'
import { UserMenu } from './UserMenu'
import { currentNavItem, type NavConfig } from './nav-config'

export function MobileTopBar({ nav }: { nav: NavConfig }) {
  const location = useLocation()
  const current = currentNavItem(nav, location.pathname, location.hash)
  const { viewFarmLabel, loading: farmsLoading } = useFarm()

  return (
    <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5 md:hidden print:hidden">
      <img src="/assets/sompo-mark.png" alt="" aria-hidden="true" className="h-8 w-8 shrink-0" />
      <div className="min-w-0 flex-1">
        <b className="block truncate text-[14.5px] font-extrabold leading-tight text-ink">
          {current?.label ?? nav.label}
        </b>
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-ink-muted">
          <span className="truncate">
            {farmsLoading ? SHELL.carregandoFazendas : viewFarmLabel || SHELL.semEscopo}
          </span>
          <SyncWidget compact />
        </span>
      </div>
      <ThemeToggle />
      <UserMenu size={32} />
    </header>
  )
}
