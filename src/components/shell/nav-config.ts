/**
 * nav-config.ts — objeto de navegação do shell por role (traduz o NAV do
 * protótipo app-shell para rotas reais do react-router).
 *
 * Regras:
 * - `to` é sempre uma rota real existente. Views do protótipo sem página
 *   própria na Fase 0 usam `deferred: true` (renderizadas desabilitadas, com
 *   hint "Em breve"). Nada aponta para rota inexistente (zero 404).
 * - `currentNavItem` resolve o título do crumb/rail/topbar comparando o
 *   pathname (sem hash) com `item.to`, com prioridade para itens ancorados
 *   por hash quando a rota tiver uma âncora explícita.
 */
import type { Role } from '../../lib/roles'
import type { ChipTone } from '../ui/Chip'
import type { IconName } from '../ui/Icon'

export type NavItemId =
  | 'overview'
  | 'fazendas'
  | 'frota'
  | 'turno'
  | 'analises'
  | 'revisao'
  | 'portfolio'
  | 'console'
  | 'pedidos'
  | 'auditoria'
  | 'clientes'
  | 'configuracoes'

export interface NavItem {
  id: NavItemId
  label: string
  icon: IconName
  to: string
  /** Prefixo extra de pathname para active state quando necessário. */
  match?: string
  badge?: { count: number; tone?: ChipTone } | null
  /** View do protótipo sem página própria na Fase 0 → item desabilitado. */
  deferred?: boolean
}

export interface NavGroup {
  id: string
  label: string
  items: NavItem[]
}

export interface NavConfig {
  role: Role
  /** Rótulo do rail (ex.: 'Produtor'). */
  label: string
  /** Rótulo do chip de usuário (ex.: 'Produtor rural'). */
  userLabel: string
  /** Rota home pós-login da role. */
  home: string
  groups: NavGroup[]
  /** Bottom nav mobile (o FAB entra via `cta`). */
  tabs: NavItem[]
  /** Ação primária (ex.: 'Nova vistoria' → /wizard). `null` = sem FAB. */
  cta: { label: string; to: string } | null
}

export const NAV_BY_ROLE: Record<Role, NavConfig> = {
  FIELD_OPERATOR: {
    role: 'FIELD_OPERATOR',
    label: 'Operador',
    userLabel: 'Operador de campo',
    home: '/turn',
    groups: [
      {
        id: 'turno',
        label: 'Turno',
        items: [
          { id: 'turno', label: 'Meu turno', icon: 'build', to: '/turn' },
          { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
        ],
      },
    ],
    tabs: [
      { id: 'turno', label: 'Turno', icon: 'build', to: '/turn' },
      { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
    ],
    cta: null,
  },

  RURAL_USER: {
    role: 'RURAL_USER',
    label: 'Produtor',
    userLabel: 'Produtor rural',
    home: '/dashboard',
    groups: [
      {
        id: 'operacao',
        label: 'Operação',
        items: [
          { id: 'overview', label: 'Visão geral', icon: 'home', to: '/dashboard' },
          { id: 'fazendas', label: 'Fazendas', icon: 'agriculture', to: '/farms' },
          { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
        ],
      },
      {
        id: 'inteligencia',
        label: 'Inteligência',
        items: [
          { id: 'analises', label: 'Análises', icon: 'monitoring', to: '/analises' },
        ],
      },
      {
        id: 'conta',
        label: 'Conta',
        items: [
          { id: 'configuracoes', label: 'Configurações', icon: 'settings', to: '/settings' },
        ],
      },
    ],
    tabs: [
      { id: 'overview', label: 'Início', icon: 'home', to: '/dashboard' },
      { id: 'fazendas', label: 'Fazendas', icon: 'agriculture', to: '/farms' },
      { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
      { id: 'analises', label: 'Análises', icon: 'monitoring', to: '/analises' },
    ],
    cta: { label: 'Nova vistoria', to: '/wizard' },
  },

  SOMPO_REVIEWER: {
    role: 'SOMPO_REVIEWER',
    label: 'Analista Sompo',
    userLabel: 'Analista de revisão',
    home: '/reviewer',
    groups: [
      {
        id: 'revisao',
        label: 'Revisão',
        items: [
          { id: 'revisao', label: 'Fila de revisão', icon: 'fact_check', to: '/reviewer' },
          { id: 'portfolio', label: 'Portfólio', icon: 'grid_view', to: '/portfolio' },
          { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
        ],
      },
    ],
    tabs: [
      { id: 'revisao', label: 'Fila', icon: 'fact_check', to: '/reviewer' },
      { id: 'portfolio', label: 'Portfólio', icon: 'grid_view', to: '/portfolio' },
      { id: 'frota', label: 'Frota', icon: 'list_alt', to: '/fleet' },
    ],
    cta: null,
  },

  DATA_ADMIN_DEMO: {
    role: 'DATA_ADMIN_DEMO',
    label: 'Console',
    userLabel: 'Admin de dados',
    home: '/admin',
    groups: [
      {
        id: 'op_interna',
        label: 'Operação interna',
        items: [
          { id: 'console', label: 'Overview', icon: 'terminal', to: '/admin' },
          { id: 'pedidos', label: 'Acessos', icon: 'rule', to: '/admin#pedidos' },
          { id: 'auditoria', label: 'Auditoria', icon: 'verified_user', to: '/admin#logs' },
          { id: 'clientes', label: 'Organizações', icon: 'business', to: '/admin#clientes' },
          { id: 'configuracoes', label: 'Configurações', icon: 'settings', to: '/settings' },
        ],
      },
    ],
    tabs: [
      { id: 'console', label: 'Overview', icon: 'terminal', to: '/admin' },
      { id: 'pedidos', label: 'Acessos', icon: 'rule', to: '/admin#pedidos' },
      { id: 'auditoria', label: 'Auditoria', icon: 'verified_user', to: '/admin#logs' },
    ],
    cta: null,
  },
}

/** Nav da role; `null` quando a role ainda não foi resolvida (metadata ausente). */
export function navForRole(role: Role | null | undefined): NavConfig | null {
  if (!role) return null
  return NAV_BY_ROLE[role] ?? null
}

/** Home pós-login da role; `null` quando a role não foi resolvida. */
export function homeForRole(role: Role | null | undefined): string | null {
  return navForRole(role)?.home ?? null
}

function splitHash(to: string): [path: string, hash: string] {
  const idx = to.indexOf('#')
  return idx < 0 ? [to, ''] : [to.slice(0, idx), to.slice(idx)]
}

/**
 * Item de nav ativo para o pathname (e hash) atuais. Itens ancorados por hash
 * têm prioridade quando o hash bate; caso contrário
 * vence o item sem hash cujo path é exatamente o pathname.
 */
export function currentNavItem(nav: NavConfig, pathname: string, hash = ''): NavItem | null {
  const items = nav.groups.flatMap((group) => group.items)
  const byHash = items.find((item) => {
    const [path, h] = splitHash(item.to)
    return h !== '' && pathname === path && hash === h
  })
  if (byHash) return byHash
  return items.find((item) => !item.to.includes('#') && pathname === item.to) ?? null
}
