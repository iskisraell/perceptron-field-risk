/**
 * SideRail.tsx — rail lateral compacta (72px) e expandida (250px em ≥1280px).
 * Abaixo de 1280px a rail é só ícones; a partir de xl (1280px) mostra labels + CTA.
 * O usuário pode recolher/expandir manualmente via botão (persistido em localStorage).
 * Marca SOMPO + CTA + grupos de nav + rodapé com SyncWidget e chip de usuário.
 */
import { useUser } from '@clerk/react'
import { Link, useLocation } from 'react-router-dom'
import { SHELL } from '../../lib/copy'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { SyncWidget } from './SyncWidget'
import { UserMenu } from './UserMenu'
import { currentNavItem, type NavConfig, type NavItem } from './nav-config'

const itemBase =
  'relative flex w-full items-center gap-2.5 rounded-[10px] py-2 text-[14px] font-bold transition'
const itemIdle = 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
const itemActive = 'bg-brand-soft text-brand'

export function SideRail({
  nav,
  collapsed,
  onToggle,
}: {
  nav: NavConfig
  collapsed: boolean
  onToggle: () => void
}) {
  const { user } = useUser()
  const location = useLocation()
  const current = currentNavItem(nav, location.pathname, location.hash)
  const name =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
    user?.primaryEmailAddress?.emailAddress ||
    'Conta'

  return (
    <aside
      aria-label={SHELL.navegacaoPrincipal}
      className="sticky top-0 hidden h-screen min-w-0 flex-col overflow-hidden border-r border-line bg-surface md:flex print:hidden"
    >
      <div className={`relative flex border-b border-line py-3 ${collapsed ? 'flex-col items-center justify-center gap-2 px-2' : 'items-center justify-center px-2 xl:justify-start xl:px-4'}`}>
        <Link to={nav.home} className="inline-flex min-w-0 items-center gap-2.5" aria-label="Sompo, início">
          <img src="/assets/sompo-mark.png" alt="" aria-hidden="true" className="h-9 w-9 shrink-0" />
          <span className={collapsed ? 'hidden' : 'hidden min-w-0 flex-col leading-tight xl:flex'}>
            <b className="text-[14.5px] font-extrabold uppercase tracking-[0.04em] text-ink">SOMPO</b>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand">{nav.label}</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
          aria-expanded={!collapsed}
          className={`${collapsed ? '' : 'ml-auto'} hidden size-8 shrink-0 place-items-center rounded-full text-ink-muted transition hover:bg-surface-subtle hover:text-ink xl:grid`}
        >
          <Icon name={collapsed ? 'menu' : 'menu_open'} className="text-[19px]" />
        </button>
      </div>

      {nav.cta && (
        <div className={collapsed ? 'px-2 pb-3 pt-4' : 'px-2 pb-3 pt-4 xl:px-3'}>
          <Button to={nav.cta.to} aria-label={nav.cta.label} className="w-full px-0 xl:px-6">
            <Icon name="add" className={collapsed ? 'text-[19px]' : 'text-[19px] xl:hidden'} />
            <span className={collapsed ? 'hidden' : 'hidden xl:inline'}>{nav.cta.label}</span>
          </Button>
        </div>
      )}

      <nav className="scrollbar-app flex-1 overflow-x-hidden overflow-y-auto px-3 py-3">
        {nav.groups.map((group) => (
          <div key={group.id} className="mb-4">
            <p className={collapsed ? 'hidden' : 'mb-1.5 hidden px-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ink-soft xl:block'}>
              {group.label}
            </p>
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <SideRailItem key={item.id} item={item} active={current?.id === item.id} collapsed={collapsed} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="flex flex-col gap-2.5 border-t border-line p-2 xl:p-3">
        <div className={collapsed ? 'flex justify-center' : 'flex justify-center xl:hidden'}>
          <SyncWidget compact iconOnly />
        </div>
        <div className={collapsed ? 'hidden' : 'hidden xl:block'}>
          <SyncWidget />
        </div>
        <div className="flex items-center justify-center gap-2.5 px-1 py-1 xl:justify-start xl:px-2">
          <UserMenu size={32} />
          <span className={collapsed ? 'hidden' : 'hidden min-w-0 leading-tight xl:block'}>
            <b className="block truncate text-[13px] text-ink">{name}</b>
            <span className="block text-[11px] font-bold uppercase tracking-[0.06em] text-brand-dark">
              {nav.userLabel}
            </span>
          </span>
        </div>
      </div>
    </aside>
  )
}

function SideRailItem({
  item,
  active,
  collapsed,
}: {
  item: NavItem
  active: boolean
  collapsed: boolean
}) {
  const itemLayout = collapsed ? 'justify-center px-2' : 'justify-center px-2 xl:justify-start xl:px-3'
  const labelClass = collapsed ? 'hidden' : 'hidden flex-1 truncate xl:block'

  if (item.deferred) {
    return (
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-label={item.label}
        className={`${itemBase} ${itemLayout} cursor-not-allowed text-ink-soft opacity-60`}
      >
        <Icon name={item.icon} className="text-[19px] opacity-70" />
        <span className={`${labelClass} text-left`}>{item.label}</span>
      </button>
    )
  }

  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      aria-label={item.label}
      className={`${itemBase} ${itemLayout} ${active ? itemActive : itemIdle}`}
    >
      <Icon name={item.icon} className={`text-[19px] ${active ? 'opacity-100' : 'opacity-75'}`} />
      <span className={labelClass}>{item.label}</span>
      {item.badge && (
        <span className={collapsed ? 'hidden' : 'hidden rounded-full bg-gray-100 px-2 py-0.5 text-[11.5px] font-extrabold text-ink-muted dark:bg-white/10 xl:inline-flex'}>
          {item.badge.count}
        </span>
      )}
    </Link>
  )
}
