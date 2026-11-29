/**
 * Portfolio.tsx — visão macro e detalhe do portfólio do analista Sompo.
 *
 * A visão geral consome o read model analítico do backend. O detalhe mantém a
 * leitura por equipamento já existente, com risco, revisão e cobertura.
 * O frontend nunca agrega, calcula score/classificação/selo ou amplia escopo.
 */
import { useEffect, useState } from 'react'
import { useAuth } from '@clerk/react'
import { apiClient, isApiError, type AnalystPortfolio, type OperationMode } from '../lib/api'
import { useFarm } from '../components/shell/FarmContext'
import { PortfolioDistribution } from '../components/portfolio/portfolio-distribution'
import { PortfolioEquipmentTable } from '../components/portfolio/portfolio-equipment-table'
import { PortfolioFarmList } from '../components/portfolio/portfolio-farm-list'
import { PortfolioFocus } from '../components/portfolio/portfolio-focus'
import { PortfolioOverview } from '../components/portfolio/portfolio-overview'
import { PortfolioSummary } from '../components/portfolio/portfolio-summary'
import { Button } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { FieldLabel, Select } from '../components/ui/Input'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'

const RISK_RANGE_OPTIONS = [
  { value: '', label: 'Todos os riscos' },
  { value: '70-100', label: 'Risco alto (70 a 100)' },
  { value: '50-69', label: 'Risco moderado (50 a 69)' },
  { value: '0-49', label: 'Risco baixo (0 a 49)' },
]

const PERIOD_OPTIONS = [
  { value: '3m', label: 'Últimos 3 meses' },
  { value: '12m', label: 'Últimos 12 meses' },
  { value: '24m', label: 'Últimos 24 meses' },
] as const

type Period = (typeof PERIOD_OPTIONS)[number]['value']
type View = 'overview' | 'detail'

interface Filters {
  farmId: string
  period: Period
  riskRange: string
  operationMode: OperationMode | ''
  q: string
}

const EMPTY_FILTERS: Filters = { farmId: '', period: '12m', riskRange: '', operationMode: '', q: '' }

const PORTFOLIO_COPY = {
  eyebrow: 'Sompo · Analista',
  title: 'Visão geral do portfólio',
  meta: 'Leitura macro da carteira ativa, com evolução, cobertura e prioridades de revisão.',
  loadingOverview: 'Carregando visão geral…',
  loadingDetail: 'Carregando equipamentos…',
  erroOverview: 'Não foi possível carregar a visão geral do portfólio.',
  erroDetail: 'Não foi possível carregar os equipamentos do portfólio.',
  offline: 'Sem conexão. Os dados podem estar desatualizados.',
  semPortfolio: 'Você ainda não tem portfólio atribuído. Quando receber uma atribuição, a visão aparece aqui.',
  semEquipamentos: 'Não há equipamentos ativos no escopo selecionado.',
  vazioFiltros: 'Nenhum equipamento corresponde aos filtros selecionados.',
  abrirFila: 'Abrir fila de revisão',
  buscar: 'Marca, modelo ou série',
  limpar: 'Limpar filtros',
  farmsLabel: 'Fazenda',
}

export function Portfolio() {
  const { isSignedIn } = useAuth()
  const { farms, loading: farmsLoading } = useFarm()
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [draftQ, setDraftQ] = useState('')
  const [view, setView] = useState<View>('overview')

  const [overview, setOverview] = useState<Awaited<ReturnType<typeof apiClient.analytics.portfolioOverview>> | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [portfolio, setPortfolio] = useState<AnalystPortfolio | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [online, setOnline] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    void apiClient.health
      .get()
      .then(() => !cancelled && setOnline(true))
      .catch(() => !cancelled && setOnline(false))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!isSignedIn) return
    let cancelled = false
    const { from, to } = periodDates(filters.period)
    setOverviewLoading(true)
    setOverviewError(null)
    void apiClient.analytics
      .portfolioOverview({
        from,
        to,
        ...(filters.farmId ? { farmId: filters.farmId } : {}),
        ...(filters.operationMode ? { operationMode: filters.operationMode } : {}),
      })
      .then((data) => {
        if (!cancelled) setOverview(data)
      })
      .catch((err) => {
        if (!cancelled) setOverviewError(isApiError(err) ? err.message : PORTFOLIO_COPY.erroOverview)
      })
      .finally(() => {
        if (!cancelled) setOverviewLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isSignedIn, filters.farmId, filters.operationMode, filters.period])

  useEffect(() => {
    if (!isSignedIn || view !== 'detail') return
    let cancelled = false
    setDetailLoading(true)
    setDetailError(null)
    const params: { farmId?: string; riskRange?: string; operationMode?: OperationMode; q?: string } = {}
    if (filters.farmId) params.farmId = filters.farmId
    if (filters.riskRange) params.riskRange = filters.riskRange
    if (filters.operationMode) params.operationMode = filters.operationMode
    if (filters.q) params.q = filters.q

    void apiClient.analytics
      .portfolio(params)
      .then((data) => {
        if (!cancelled) setPortfolio(data)
      })
      .catch((err) => {
        if (!cancelled) setDetailError(isApiError(err) ? err.message : PORTFOLIO_COPY.erroDetail)
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isSignedIn, view, filters.farmId, filters.riskRange, filters.operationMode, filters.q])

  function applyFilter(patch: Partial<Filters>) {
    setFilters((current) => ({ ...current, ...patch }))
  }

  function applyQ() {
    applyFilter({ q: draftQ.trim() })
  }

  function clearFilters() {
    setDraftQ('')
    setFilters(EMPTY_FILTERS)
  }

  const overviewFiltersActive = filters.farmId !== '' || filters.period !== '12m' || filters.operationMode !== ''
  const detailFiltersActive = filters.farmId !== '' || filters.riskRange !== '' || filters.operationMode !== '' || filters.q !== ''
  const offline = online === false
  const overviewLoaded = !overviewLoading && overview !== null && overviewError === null
  const detailLoaded = !detailLoading && portfolio !== null && detailError === null
  const emptyOverview = overviewLoaded && overview.scope.farmCount === 0 && overview.scope.equipmentCount === 0
  const emptyDetail = detailLoaded && portfolio.byEquipment.length === 0

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <Reveal>
        <PageHeader
          eyebrow={PORTFOLIO_COPY.eyebrow}
          title={PORTFOLIO_COPY.title}
          meta={<>{offline && <>{PORTFOLIO_COPY.offline} </>}{PORTFOLIO_COPY.meta}</>}
          actions={
            <Button to="/reviewer" variant="outline" size="md">
              <Icon name="fact_check" className="text-[18px]" />
              {PORTFOLIO_COPY.abrirFila}
            </Button>
          }
        />
      </Reveal>

      <Reveal delay={0.04}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-[220px]">
            <FieldLabel label={PORTFOLIO_COPY.farmsLabel}>
              <Select
                value={filters.farmId}
                onChange={(event) => applyFilter({ farmId: event.target.value })}
                disabled={farmsLoading || farms.length === 0}
              >
                <option value="">Todas as fazendas</option>
                {farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
              </Select>
            </FieldLabel>
          </div>

          <div className="w-full sm:w-[190px]">
            <FieldLabel label="Período">
              <Select value={filters.period} onChange={(event) => applyFilter({ period: event.target.value as Period })}>
                {PERIOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </FieldLabel>
          </div>

          <div className="w-full sm:w-[180px]">
            <FieldLabel label="Modo de operação">
              <Select value={filters.operationMode} onChange={(event) => applyFilter({ operationMode: event.target.value as OperationMode | '' })}>
                <option value="">Todos</option>
                <option value="CAMPO">Campo</option>
                <option value="TRANSPORTE">Transporte</option>
              </Select>
            </FieldLabel>
          </div>

          {view === 'detail' && (
            <>
              <div className="w-full sm:w-[220px]">
                <FieldLabel label="Risco">
                  <Select value={filters.riskRange} onChange={(event) => applyFilter({ riskRange: event.target.value })}>
                    {RISK_RANGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </Select>
                </FieldLabel>
              </div>
              <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-3.5">
                <Icon name="search" className="shrink-0 text-[16px] text-ink-soft" />
                <input
                  value={draftQ}
                  onChange={(event) => setDraftQ(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') applyQ() }}
                  placeholder={PORTFOLIO_COPY.buscar}
                  aria-label="Buscar nos equipamentos"
                  className="w-full bg-transparent text-[15px] font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
                />
              </div>
            </>
          )}

          {(view === 'overview' ? overviewFiltersActive : detailFiltersActive) && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="mb-1">{PORTFOLIO_COPY.limpar}</Button>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.06}>
        <div className="flex w-full items-center gap-1 rounded-[12px] border border-line bg-surface-subtle p-1" role="tablist" aria-label="Leitura do portfólio">
          <TabButton active={view === 'overview'} onClick={() => setView('overview')} icon="dashboard">Visão geral</TabButton>
          <TabButton active={view === 'detail'} onClick={() => setView('detail')} icon="agriculture">Equipamentos</TabButton>
        </div>
      </Reveal>

      {view === 'overview' ? (
        <OverviewContent
          isSignedIn={Boolean(isSignedIn)}
          loading={overviewLoading}
          error={overviewError}
          overview={overview}
          empty={emptyOverview}
          activeFarmId={filters.farmId || undefined}
          onSelectFarm={(farmId) => applyFilter({ farmId: farmId ?? '' })}
        />
      ) : (
        <DetailContent
          isSignedIn={Boolean(isSignedIn)}
          loading={detailLoading}
          error={detailError}
          portfolio={portfolio}
          empty={emptyDetail}
          hasFilters={detailFiltersActive}
          activeFarmId={filters.farmId || undefined}
          onSelectFarm={(farmId) => applyFilter({ farmId: farmId ?? '' })}
        />
      )}
    </section>
  )
}

function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: string; children: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-[9px] px-4 text-[13.5px] font-extrabold transition ${active ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:bg-surface/70 hover:text-ink'}`}
    >
      <Icon name={icon} className="text-[17px]" />
      {children}
    </button>
  )
}

function OverviewContent({
  isSignedIn,
  loading,
  error,
  overview,
  empty,
  activeFarmId,
  onSelectFarm,
}: {
  isSignedIn: boolean
  loading: boolean
  error: string | null
  overview: Awaited<ReturnType<typeof apiClient.analytics.portfolioOverview>> | null
  empty: boolean
  activeFarmId?: string
  onSelectFarm: (farmId: string | undefined) => void
}) {
  if (!isSignedIn) return <EmptyState>{PORTFOLIO_COPY.semPortfolio}</EmptyState>
  if (loading) return <LoadingState>{PORTFOLIO_COPY.loadingOverview}</LoadingState>
  if (error) return <ErrorState>{error}</ErrorState>
  if (empty) return <EmptyState>{PORTFOLIO_COPY.semPortfolio}</EmptyState>
  if (!overview) return null
  return <PortfolioOverview overview={overview} activeFarmId={activeFarmId} onSelectFarm={onSelectFarm} />
}

function DetailContent({
  isSignedIn,
  loading,
  error,
  portfolio,
  empty,
  hasFilters,
  activeFarmId,
  onSelectFarm,
}: {
  isSignedIn: boolean
  loading: boolean
  error: string | null
  portfolio: AnalystPortfolio | null
  empty: boolean
  hasFilters: boolean
  activeFarmId?: string
  onSelectFarm: (farmId: string | undefined) => void
}) {
  if (!isSignedIn) return <EmptyState>{PORTFOLIO_COPY.semPortfolio}</EmptyState>
  if (loading) return <LoadingState>{PORTFOLIO_COPY.loadingDetail}</LoadingState>
  if (error) return <ErrorState>{error}</ErrorState>
  if (empty) return <EmptyState>{hasFilters ? PORTFOLIO_COPY.vazioFiltros : PORTFOLIO_COPY.semEquipamentos}</EmptyState>
  if (!portfolio) return null

  return (
    <>
      <Reveal delay={0.08}><PortfolioSummary portfolio={portfolio} /></Reveal>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(320px,0.85fr)]">
        <Reveal delay={0.1} className="min-w-0"><PortfolioEquipmentTable portfolio={portfolio} /></Reveal>
        <Reveal delay={0.12} className="min-w-0"><PortfolioFocus portfolio={portfolio} /></Reveal>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <Reveal delay={0.1} className="min-w-0">
          <PortfolioFarmList portfolio={portfolio} activeFarmId={activeFarmId} onSelectFarm={onSelectFarm} />
        </Reveal>
        <Reveal delay={0.12} className="min-w-0"><PortfolioDistribution portfolio={portfolio} /></Reveal>
      </div>
    </>
  )
}

function LoadingState({ children }: { children: string }) {
  return <Reveal><p className="m-0 text-[15px] text-ink-muted">{children}</p></Reveal>
}

function EmptyState({ children }: { children: string }) {
  return <Reveal><p className="m-0 rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center text-[15px] text-ink-muted">{children}</p></Reveal>
}

function ErrorState({ children }: { children: string }) {
  return <Reveal><p role="alert" className="m-0 rounded-[10px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">{children}</p></Reveal>
}

function periodDates(period: Period): { from: string; to: string } {
  const to = new Date()
  const from = new Date(to)
  const months = period === '3m' ? 3 : period === '24m' ? 24 : 12
  from.setUTCMonth(from.getUTCMonth() - months)
  from.setUTCHours(0, 0, 0, 0)
  return { from: from.toISOString(), to: to.toISOString() }
}
