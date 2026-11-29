/**
 * Riscos.tsx — Investigação de Risco (S8).
 *
 * Registro auditável de todos os alertas operacionais, com sub-navegação por
 * tipo (clima, hídrico, comportamento, cerca, sistema) e filtros por fazenda/
 * severidade/status. É o ponto de "por que esse risco existe e o que fazer" —
 * uma aba da página do proprietário, ao lado da Visão Geral (não um item de
 * menu à parte).
 *
 * A aba Clima é a leitura 02 · Clima & Operação: além do registro, cruza chuva,
 * temperatura, vento e previsão com localização, máquinas, caminhões, tipo de
 * operação, cultura, safra e áreas de risco (`components/riscos/`).
 *
 * O cabeçalho da página é fixo (`StickyKpiHeader`): a pergunta que a aba
 * responde e os KPIs de atenção continuam visíveis enquanto a pessoa rola a
 * tabela — é o padrão das páginas do produtor.
 */
import { useEffect, useMemo, useState } from 'react'
import { useAuth, useUser } from '@clerk/react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { SEVERITY_LABEL, SEVERITY_TONE, TYPE_LABEL } from '../components/overview/alerts-panel'
import { OverviewTabs } from '../components/overview/overview-tabs'
import { useFarmsWeather } from '../components/overview/use-farms-weather'
import { useProducerFleet } from '../components/fleet/use-producer-fleet'
import { buildClimateOperation } from '../components/riscos/climate-operation-data'
import { buildClimateKpis, ClimateOperationView } from '../components/riscos/climate-operation'
import { HydricRiskView } from '../components/riscos/hydric-risk-view'
import { useFarmsForecast } from '../components/riscos/use-farms-forecast'
import { useFarm } from '../components/shell/FarmContext'
import { Card } from '../components/ui/Card'
import { Chip } from '../components/ui/Chip'
import { Icon } from '../components/ui/Icon'
import { Reveal } from '../components/ui/Reveal'
import { Select } from '../components/ui/Select'
import { StickyKpiHeader, type HeaderKpi } from '../components/ui/StickyKpiHeader'
import {
  apiClient,
  isApiError,
  type AlertSeverity,
  type AlertStatus,
  type AlertType,
  type Operation,
  type OperationalAlert,
} from '../lib/api'
import { formatDateTime } from '../lib/format'

type TypeTab = AlertType

// Uma aba por tipo de risco: cada uma é uma investigação com pergunta própria
// (ver TAB_CONTEXT) sobre o mesmo registro auditável de alertas. Hídrico tem
// leitura dedicada além do registro — as duas camadas, exposição/ANA e
// evento/GloFAS (ADR-0004), com vazão e a frota que está no local.
const TABS: { id: TypeTab; label: string }[] = [
  { id: 'CLIMATE', label: 'Clima' },
  { id: 'HYDRIC', label: 'Hídrico' },
  { id: 'TELEMETRY', label: 'Comportamento' },
  { id: 'GEOFENCE', label: 'Cerca operacional' },
  { id: 'SYSTEM', label: 'Sistema' },
]

const STATUS_LABEL: Record<AlertStatus, string> = {
  OPEN: 'Aberto',
  ACKNOWLEDGED: 'Reconhecido',
  RESOLVED: 'Resolvido',
}

/** Contexto do cabeçalho por aba — a pergunta que aquela aba responde. */
const TAB_CONTEXT: Record<TypeTab, { eyebrow?: string; title: string; meta?: string }> = {
  CLIMATE: {
    // Sem eyebrow e sem meta: a pergunta já carrega o contexto; o detalhe de
    // como ela é respondida mora nos KPIs (ícone "i" de cada um) e nos cards.
    title: 'O clima está afetando ou pode afetar sua operação?',
  },
  HYDRIC: {
    title: 'O risco de enchente compromete minhas rotas?',
    meta: 'Vazão de rio e risco de alagamento por fazenda, no registro auditável de alertas.',
  },
  TELEMETRY: {
    eyebrow: 'Investigação de risco · Comportamento',
    title: 'Como minhas máquinas estão sendo operadas?',
    meta: 'Excesso de velocidade, frenagem brusca e uso fora do padrão registrados pela telemetria.',
  },
  GEOFENCE: {
    eyebrow: 'Investigação de risco · Cerca operacional',
    title: 'Algum equipamento saiu da área combinada?',
    meta: 'Entradas e saídas da cerca operacional de cada fazenda.',
  },
  SYSTEM: {
    eyebrow: 'Investigação de risco · Sistema',
    title: 'Algum sinal do sistema precisa de atenção?',
    meta: 'Falhas de integração, sincronização e processamento que afetam a leitura de risco.',
  },
}

/** KPIs de atenção das abas que não são clima: o retrato do próprio registro. */
function buildAlertKpis(alerts: OperationalAlert[], scoped: OperationalAlert[]): HeaderKpi[] {
  const open = scoped.filter((alert) => alert.status === 'OPEN')
  const critical = open.filter((alert) => alert.severity === 'CRITICAL').length
  const warning = open.filter((alert) => alert.severity === 'WARNING').length
  const acknowledged = scoped.filter((alert) => alert.status === 'ACKNOWLEDGED').length
  const farms = new Set(scoped.map((alert) => alert.farmId).filter(Boolean)).size

  const now = Date.now()
  const DAY = 24 * 60 * 60 * 1000
  const last24h = scoped.filter((alert) => now - new Date(alert.occurredAt).getTime() <= DAY).length
  const previous24h = scoped.filter((alert) => {
    const age = now - new Date(alert.occurredAt).getTime()
    return age > DAY && age <= 2 * DAY
  }).length
  const delta = last24h - previous24h

  return [
    {
      id: 'abertos',
      label: 'Riscos abertos',
      value: String(open.length),
      info: `de ${scoped.length} registros nessa aba`,
      icon: 'notifications_active',
      tone: open.length > 0 ? 'danger' : 'success',
    },
    {
      id: 'criticos',
      label: 'Críticos',
      value: String(critical),
      info: 'abertos com severidade crítica',
      icon: 'priority_high',
      tone: critical > 0 ? 'danger' : 'success',
    },
    {
      id: 'atencao',
      label: 'Em atenção',
      value: String(warning),
      info: 'abertos com severidade de atenção',
      icon: 'warning',
      tone: warning > 0 ? 'warning' : 'success',
    },
    {
      id: 'reconhecidos',
      label: 'Reconhecidos',
      value: String(acknowledged),
      info: 'já vistos, ainda não resolvidos',
      icon: 'fact_check',
      tone: 'neutral',
    },
    {
      id: 'fazendas',
      label: 'Fazendas afetadas',
      value: String(farms),
      info: 'com pelo menos um registro nessa aba',
      icon: 'location_on',
      tone: farms > 0 ? 'warning' : 'success',
    },
    {
      id: 'ritmo',
      label: 'Últimas 24h',
      value: String(last24h),
      info: `${alerts.length} registros no total do período lido`,
      icon: 'schedule',
      tone: last24h > 0 ? 'warning' : 'success',
      trend: {
        direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
        label: `${delta > 0 ? '+' : ''}${delta} vs. 24h anteriores`,
        good: delta === 0 ? null : delta < 0,
      },
    },
  ]
}

export function Riscos() {
  const { isSignedIn } = useAuth()
  const { user } = useUser()
  const { farms, viewFarmId: farmId, setViewFarmId: setFarmId, clearViewFarmFilter } = useFarm()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (searchParams.get('tipo') as TypeTab | null) ?? TABS[0].id
  const [severity, setSeverity] = useState<AlertSeverity | 'ALL'>('ALL')
  const [status, setStatus] = useState<AlertStatus | 'ALL'>('OPEN')

  const [alerts, setAlerts] = useState<OperationalAlert[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const page = await apiClient.alerts.list({ pageSize: 100 })
        if (!cancelled) setAlerts(page.data)
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Não foi possível carregar os riscos.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Fatos que só a aba Clima cruza. A frota vem sem as fotos laterais: aqui
  // interessa modo de operação e fazenda do equipamento, não a evidência.
  const isClimateTab = tab === 'CLIMATE'
  const isHydricTab = tab === 'HYDRIC'
  const fleet = useProducerFleet({ includeLateralPhotos: false })
  const [operations, setOperations] = useState<Operation[]>([])

  useEffect(() => {
    if (!isSignedIn) return
    let cancelled = false
    void (async () => {
      try {
        const page = await apiClient.operations.list({ pageSize: 100 })
        if (!cancelled) setOperations(page.data)
      } catch {
        // Sem operações a leitura segue: a exposição passa a considerar só a
        // frota cadastrada, e a UI já diz que "em curso" pode estar vazio.
        if (!cancelled) setOperations([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isSignedIn])

  // Clima/previsão custam uma requisição por fazenda: só as buscamos na aba que
  // realmente as lê (lista vazia faz os hooks pararem sem violar a ordem deles).
  // O snapshot de contexto serve duas abas — Clima e Hídrico leem a mesma
  // leitura de `/api/context/weather` (clima + vazão vêm juntos).
  const contextFarms = useMemo(
    () => (!isClimateTab && !isHydricTab ? [] : farmId === 'ALL' ? farms : farms.filter((farm) => farm.id === farmId)),
    [isClimateTab, isHydricTab, farms, farmId],
  )
  // A previsão de 15 dias, essa sim, só a aba Clima consome.
  const scopedFarms = useMemo(() => (isClimateTab ? contextFarms : []), [isClimateTab, contextFarms])
  const farmsWeather = useFarmsWeather(contextFarms)
  const farmsForecast = useFarmsForecast(scopedFarms)

  const climate = useMemo(
    () =>
      buildClimateOperation({
        farms: scopedFarms,
        weatherRows: farmsWeather.rows,
        forecastByFarm: farmsForecast.byFarm,
        equipment: fleet.equipment,
        operations,
      }),
    [scopedFarms, farmsWeather.rows, farmsForecast.byFarm, fleet.equipment, operations],
  )

  const setTab = (next: TypeTab) => {
    searchParams.set('tipo', next)
    setSearchParams(searchParams, { replace: true })
  }

  /** Registros da aba já limitados à fazenda em foco — base dos KPIs do topo. */
  const scopedAlerts = useMemo(
    () => alerts.filter((alert) => alert.type === tab && (farmId === 'ALL' || alert.farmId === farmId)),
    [alerts, tab, farmId],
  )

  const filtered = useMemo(
    () =>
      scopedAlerts.filter((alert) => {
        if (severity !== 'ALL' && alert.severity !== severity) return false
        if (status !== 'ALL' && alert.status !== status) return false
        return true
      }),
    [scopedAlerts, severity, status],
  )

  const climateLoading = farmsWeather.loading || farmsForecast.loading || fleet.loading
  const kpis = isClimateTab ? buildClimateKpis(climate) : buildAlertKpis(alerts, scopedAlerts)
  const context = TAB_CONTEXT[tab]
  const farmName = (id: string | null) => (id ? farms.find((farm) => farm.id === id)?.name ?? '—' : '—')

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <StickyKpiHeader
        eyebrow={context.eyebrow}
        title={context.title}
        meta={context.meta}
        greeting={user?.firstName ? { name: user.firstName.split(' ')[0], imageUrl: user.imageUrl } : undefined}
        kpis={kpis}
        loading={isClimateTab ? climateLoading : loading}
      />

      <OverviewTabs />

      {TABS.length > 1 && (
        <Reveal delay={0.03}>
          <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition-colors ${
                  tab === item.id ? 'bg-brand-site text-white' : 'bg-surface-subtle text-ink-soft hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </Reveal>
      )}

      <Reveal delay={0.05}>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select tone="subtle" aria-label="Filtrar por fazenda" value={farmId} onChange={(event) => setFarmId(event.target.value)} className="!w-auto !min-w-[130px]">
            <option value="ALL">Todas as fazendas</option>
            {farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
          </Select>
          <Select tone="subtle" aria-label="Filtrar por severidade" value={severity} onChange={(event) => setSeverity(event.target.value as AlertSeverity | 'ALL')} className="!w-auto !min-w-[112px]">
            <option value="ALL">Toda severidade</option>
            <option value="CRITICAL">Crítico</option>
            <option value="WARNING">Atenção</option>
            <option value="INFO">Informativo</option>
          </Select>
          <Select tone="subtle" aria-label="Filtrar por status" value={status} onChange={(event) => setStatus(event.target.value as AlertStatus | 'ALL')} className="!w-auto !min-w-[112px]">
            <option value="ALL">Todo status</option>
            <option value="OPEN">Aberto</option>
            <option value="ACKNOWLEDGED">Reconhecido</option>
            <option value="RESOLVED">Resolvido</option>
          </Select>
          {(farmId !== 'ALL' || severity !== 'ALL' || status !== 'OPEN') && (
            <button
              type="button"
              onClick={() => { clearViewFarmFilter(); setSeverity('ALL'); setStatus('OPEN') }}
              className="px-1.5 text-[11px] font-bold text-ink-soft/80 underline-offset-2 hover:text-ink hover:underline"
            >
              Limpar filtro
            </button>
          )}
        </div>
      </Reveal>

      {isClimateTab && (
        <Reveal delay={0.06}>
          <ClimateOperationView
            model={climate}
            weatherRows={farmsWeather.rows}
            loading={climateLoading}
            selectedFarmId={farmId === 'ALL' ? null : farmId}
          />
        </Reveal>
      )}

      {isHydricTab && (
        <Reveal delay={0.06}>
          <HydricRiskView
            weatherRows={farmsWeather.rows}
            equipment={fleet.equipment}
            loading={farmsWeather.loading || fleet.loading}
          />
        </Reveal>
      )}

      <Reveal delay={0.07}>
        <div className="flex min-w-0 flex-col gap-3">
          {isClimateTab && (
            <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Registro auditável de alertas de clima</p>
          )}
          {isHydricTab && (
            <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Registro auditável de alertas hídricos</p>
          )}
          <Card className="min-w-0 overflow-hidden p-0">
          {loading ? (
            <div className="flex flex-col gap-2 p-5">
              {Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-12 animate-pulse rounded-[10px] bg-surface-subtle" />)}
            </div>
          ) : error ? (
            <p role="alert" className="m-0 p-5 text-[13.5px] font-medium text-danger-dark">{error}</p>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center">
              <Icon name="verified" className="text-[28px] text-success-dark" />
              <p className="m-0 mt-2 text-[14px] font-bold text-ink">Nenhum risco encontrado com esse filtro.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-[10.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">
                    <th className="px-4 py-3">Severidade</th>
                    <th className="px-4 py-3">Risco</th>
                    <th className="px-4 py-3">Fazenda</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3">Ocorrido em</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((alert) => (
                    <tr
                      key={alert.id}
                      onClick={alert.equipmentId ? () => navigate(`/equipment/${alert.equipmentId}`) : undefined}
                      className={`border-b border-line last:border-0 ${alert.equipmentId ? 'cursor-pointer hover:bg-surface-subtle' : ''}`}
                    >
                      <td className="px-4 py-3"><Chip tone={SEVERITY_TONE[alert.severity]}>{SEVERITY_LABEL[alert.severity]}</Chip></td>
                      <td className="px-4 py-3">
                        <span className="block font-bold text-ink">{alert.title}</span>
                        {(alert.action ?? alert.detail) && <span className="mt-0.5 block text-[12px] text-ink-soft">{alert.action ?? alert.detail}</span>}
                      </td>
                      <td className="px-4 py-3 text-ink-soft">{farmName(alert.farmId)}</td>
                      <td className="px-4 py-3 text-ink-soft">{TYPE_LABEL[alert.type]}</td>
                      <td className="px-4 py-3 text-ink-soft">{formatDateTime(alert.occurredAt)}</td>
                      <td className="px-4 py-3 text-ink-soft">{STATUS_LABEL[alert.status]}</td>
                      <td className="px-4 py-3 text-right">{alert.equipmentId && <Icon name="chevron_right" className="text-[16px] text-ink-soft" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </Card>
        </div>
      </Reveal>
    </section>
  )
}
