/**
 * Settings.tsx — tela de configuração global, segmentada por papel.
 *
 * Uma rota única (/settings) que renderiza o segmento certo conforme a role:
 * - DATA_ADMIN_DEMO → ConsoleSettings (política, integrações, ambiente).
 * - RURAL_USER      → ProducerSettings (perfil, fazendas, preferências).
 * O RequireRole da rota aceita as duas roles; sem role resolvida cai no segmento
 * do produtor (default de produto).
 */
import { useUser } from '@clerk/react'
import { ConsoleSettings } from '../components/settings/ConsoleSettings'
import { ProducerSettings } from '../components/settings/ProducerSettings'
import { ROLES } from '../lib/roles'

export function Settings() {
  const { user } = useUser()
  const role = user?.publicMetadata?.role
  if (role === ROLES.DATA_ADMIN_DEMO) return <ConsoleSettings />
  return <ProducerSettings />
}
