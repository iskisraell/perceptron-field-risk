/**
 * BottomNav.tsx — tabbar inferior fixa + FAB (<768px).
 * O FAB entra via `nav.cta` (posição central); sem CTA, só as tabs da role.
 */
import { Link, useLocation } from 'react-router-dom'
import { SHELL } from '../../lib/copy'
import { Icon } from '../ui/Icon'
import { currentNavItem, type NavConfig, type NavItem } from './nav-config'

export function BottomNav({ nav }: { nav: NavConfig }) {
  const location = useLocation()
  const current = currentNavItem(nav, location.pathname, location.hash)
  const hasCta = nav.cta != null
  const colCount = nav.tabs.length + (hasCta ? 1 : 0)

  return (
    <nav
      aria-label={SHELL.navegacaoInferior}
      className="fixed inset-x-0 bottom-0 z-[70] grid border-t border-line bg-surface px-2 pb-[calc(8px+env(safe-area-inset-bottom))] pt-1.5 md:hidden print:hidden"
      style={{ gridTemplateColumns: `repeat(${colCount}, 1fr)` }}
    >
      {hasCta ? (
        <>
          {nav.tabs[0] && <TabButton item={nav.tabs[0]} active={current?.id === nav.tabs[0].id} />}
          {nav.tabs[1] && <TabButton item={nav.tabs[1]} active={current?.id === nav.tabs[1].id} />}
          <FAB to={nav.cta!.to} label={nav.cta!.label} />
          {nav.tabs.slice(2).map((item) => (
            <TabButton key={item.id} item={item} active={current?.id === item.id} />
          ))}
        </>
      ) : (
        nav.tabs.map((item) => (
          <TabButton key={item.id} item={item} active={current?.id === item.id} />
        ))
      )}
    </nav>
  )
}

function TabButton({ item, active }: { item: NavItem; active: boolean }) {
  const cls = `flex flex-col items-center gap-0.5 rounded-[10px] py-1 text-[10px] font-extrabold transition ${
    active ? 'text-brand' : 'text-ink-soft hover:text-ink-muted'
  }`

  if (item.deferred) {
    return (
      <span aria-disabled="true" className={`${cls} opacity-45`}>
        <Icon name={item.icon} className="text-[21px]" />
        {item.label}
      </span>
    )
  }

  return (
    <Link to={item.to} aria-current={active ? 'page' : undefined} className={cls}>
      <Icon name={item.icon} className="text-[21px]" />
      {item.label}
    </Link>
  )
}

function FAB({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      title={label}
      className="flex flex-col items-center"
    >
      <span className="grid size-[52px] -translate-y-3 place-items-center rounded-full bg-brand-site text-white shadow-[0_8px_20px_rgba(223,8,42,0.35)] ring-4 ring-canvas transition hover:bg-brand-hover">
        <Icon name="add" className="text-[22px]" />
      </span>
      <span className="sr-only">{label}</span>
    </Link>
  )
}
