/**
 * overview-tabs.tsx — abas da "página do dono" (Visão Geral).
 *
 * Investigação de Risco não é um item de menu separado: é outra aba da mesma
 * página do proprietário, lado a lado com a Visão Geral — reforça que risco é
 * parte da mesma leitura do dia a dia, não uma seção à parte pra especialista.
 */
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'

const TABS = [
  { to: '/dashboard', label: 'Visão geral' },
  { to: '/riscos', label: 'Investigação de risco' },
  { to: '/fleet', label: 'Minha frota' },
  { to: '/analises', label: 'Análises' },
]

export function OverviewTabs() {
  const location = useLocation()
  const navigate = useNavigate()
  const onOverview = location.pathname === '/dashboard'

  return (
    <nav className="flex items-center gap-1.5 overflow-x-auto border-b border-line">
      {!onOverview && (
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          aria-label="Voltar pra Visão geral"
          className="-mb-px flex shrink-0 items-center gap-1 border-b-2 border-transparent pb-2.5 pr-2 text-[13.5px] font-bold text-ink-soft transition-colors hover:text-ink"
        >
          <Icon name="arrow_back" className="text-[16px]" />
        </button>
      )}
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) =>
            `-mb-px shrink-0 border-b-2 px-1 pb-2.5 text-[13.5px] font-bold transition-colors ${
              isActive ? 'border-brand-site text-ink' : 'border-transparent text-ink-soft hover:text-ink'
            }`
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  )
}
