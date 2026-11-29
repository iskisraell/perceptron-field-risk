/**
 * Analises.tsx — hub de análises do cliente (P0.4), rota /analises (RURAL_USER).
 *
 * Abas:
 * - Calendário: índice de eventos por `occurredAt` (desktop: calendário mensal
 *   + painel do dia; mobile: agenda vertical).
 * - Histórico: linha do tempo das vistorias da fazenda, com filtros e acesso
 *   ao detalhe completo de cada registro.
 * - Vencimentos: selos ACTIVE prestes a expirar (GET seals-expiring).
 *
 * Regras de contrato:
 * - O frontend NUNCA calcula/agrega score, classificação, elegibilidade ou
 *   vencimento — formata via `INSPECTION_STATUS_META`, `ScoreRing`, `Chip`,
 *   `format.ts`. O backend é o guardião.
 * - O filtro por fazenda honra `FarmContext.currentFarmId` (e o seletor do
 *   header). Owner/admin da org vê a fazenda inteira (ctx.farmIds do backend);
 *   operador sem visão de fazenda recebe vazio/no-scope — nunca forçamos
 *   farm-wide no cliente.
 */
import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '@clerk/react'
import {
  apiClient,
  isApiError,
  type AnalyticsSummary,
  type CalendarEvent,
  type Equipment,
} from '../lib/api'
import { useFarm } from '../components/shell/FarmContext'
import { OverviewTabs } from '../components/overview/overview-tabs'
import { AgendaList } from '../components/analises/agenda-list'
import { CalendarGrid, type CalendarView } from '../components/analises/calendar-grid'
import { ContributionHeatmap } from '../components/analises/contribution-heatmap'
import { ExpiringTab } from '../components/analises/expiring-tab'
import { InspectionHistoryPanel } from '../components/analises/inspection-history-panel'
import { Chip } from '../components/ui/Chip'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'
import { classificationLabel, formatScore, scoreColor } from '../lib/format'

type TabId = 'calendario' | 'historico' | 'vencimentos'

/** Visualização da aba Calendário: grid/agenda mensal ou mapa de vistorias. */
type CalendarMode = 'mensal' | 'mapa'

const CALENDAR_MODES: Array<{ id: CalendarMode; label: string }> = [
  { id: 'mensal', label: 'Mensal' },
  { id: 'mapa', label: 'Mapa' },
]

/** Janela do mapa: 12 meses (mês atual + 11 anteriores). */
const MAP_WINDOW_MONTHS = 12
/** `pageSize` máximo aceito pela API (`paginationQuerySchema`, validation.ts). */
const CALENDAR_PAGE_SIZE = 100
/** Cap defensivo de páginas do mapa (12 meses × 100 = 1.200 eventos por cap). */
const MAP_MAX_PAGES = 20

const ANALISES = {
  eyebrow: 'Produtor · Análises',
  title: 'Análises',
  meta: 'Vistorias e saúde dos equipamentos.',
  tabCalendario: 'Calendário',
  tabHistorico: 'Histórico',
  tabVencimentos: 'Vencimentos',
  semEscopo: 'Sem escopo de fazenda definido. Selecione uma fazenda para ver as análises.',
  offline: 'Sem conexão. Os dados podem estar desatualizados.',
  carregando: 'Carregando análises…',
  vazio: 'Nenhuma análise no período selecionado.',
  erro: 'Não foi possível carregar as análises.',
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'calendario', label: ANALISES.tabCalendario },
  { id: 'historico', label: ANALISES.tabHistorico },
  { id: 'vencimentos', label: ANALISES.tabVencimentos },
]

function monthRange(year?: number, month?: number): { from: string; to: string } {
  const now = new Date()
  const from = new Date(year ?? now.getFullYear(), month ?? now.getMonth(), 1)
  const to = new Date(from.getFullYear(), from.getMonth() + 1, 0, 23, 59, 59)
  return { from: from.toISOString(), to: to.toISOString() }
}

/**
 * Janela do mapa: do primeiro dia do mês 11 meses atrás até o fim do mês atual.
 * Base local do browser (mesma de `monthRange`), para casar com o `startOfDay`
 * do heatmap e do grid.
 */
function mapWindowRange(now: Date): { from: string; to: string } {
  const from = new Date(now.getFullYear(), now.getMonth() - (MAP_WINDOW_MONTHS - 1), 1)
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999)
  return { from: from.toISOString(), to: to.toISOString() }
}

/** Nome do mês em pt-BR (ex.: "agosto") para rotular os KPIs do período exibido. */
function monthLabel(fromIso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(new Date(fromIso))
}

export function Analises() {
  const { isSignedIn } = useAuth()
  const { currentFarmId, currentFarm, loading: farmLoading, error: farmError } = useFarm()
  const [tab, setTab] = useState<TabId>('calendario')
  const today = useMemo(() => new Date(), [])
  const [calendarView, setCalendarView] = useState<CalendarView>({ year: today.getFullYear(), month: today.getMonth() })

  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)
  const [online, setOnline] = useState<boolean | null>(null)

  const [equipment, setEquipment] = useState<Equipment[]>([])

  // Aba Calendário: Mensal (grid/agenda) × Mapa (heatmap de 12 meses).
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('mensal')
  // Dia clicado no mapa; abre o mês correspondente no modo Mensal (uma vez).
  const [pendingDay, setPendingDay] = useState<string | null>(null)
  const mapRange = useMemo(() => mapWindowRange(today), [today])
  const [mapEvents, setMapEvents] = useState<CalendarEvent[]>([])
  const [mapLoading, setMapLoading] = useState(false)
  const [mapError, setMapError] = useState<string | null>(null)

  const hasFarm = isSignedIn && currentFarmId != null

  // Sonda de conectividade.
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

  // Calendário do mês atual, honrando o filtro de fazenda do FarmContext.
  useEffect(() => {
    if (!hasFarm || tab !== 'calendario' || calendarMode !== 'mensal') return
    let cancelled = false
    setEventsLoading(true)
    setEventsError(null)
    setEvents([])
    const { from, to } = monthRange(calendarView.year, calendarView.month)
    void apiClient.analytics
      .calendar({ from, to, farmId: currentFarmId ?? undefined, pageSize: CALENDAR_PAGE_SIZE })
      .then((page) => {
        if (cancelled) return
        setEvents(page.data)
      })
      .catch((err) => {
        if (cancelled) return
        setEventsError(isApiError(err) ? err.message : ANALISES.erro)
      })
      .finally(() => {
        if (!cancelled) setEventsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [hasFarm, tab, currentFarmId, calendarView.year, calendarView.month, calendarMode])

  // Mapa: janela de 12 meses. Busca todas as páginas (cap defensivo) para não
  // truncar em 100 eventos, como faria um único `pageSize: 100`.
  useEffect(() => {
    if (!hasFarm || tab !== 'calendario' || calendarMode !== 'mapa') return
    let cancelled = false
    setMapLoading(true)
    setMapError(null)
    setMapEvents([])
    const { from, to } = mapRange
    const farmId = currentFarmId ?? undefined
    void (async () => {
      try {
        const collected: CalendarEvent[] = []
        let page = 1
        let hasMore = true
        while (hasMore && page <= MAP_MAX_PAGES) {
          const result = await apiClient.analytics.calendar({
            from,
            to,
            farmId,
            page,
            pageSize: CALENDAR_PAGE_SIZE,
          })
          if (cancelled) return
          collected.push(...result.data)
          hasMore = result.hasMore
          page += 1
        }
        if (!cancelled) setMapEvents(collected)
      } catch (err) {
        if (!cancelled) setMapError(isApiError(err) ? err.message : ANALISES.erro)
      } finally {
        if (!cancelled) setMapLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [hasFarm, tab, currentFarmId, calendarMode, mapRange])

  // O dia vindo do mapa é aplicado apenas à montagem do CalendarGrid. Ele é
  // limpo quando o usuário retoma a navegação (troca de modo ou de mês).
  useEffect(() => {
    if (tab !== 'calendario' && pendingDay) setPendingDay(null)
  }, [tab, pendingDay])

  // Resumo de KPIs do período (mesmo escopo do calendário), honrando a fazenda.
  useEffect(() => {
    if (!hasFarm || tab !== 'calendario' || calendarMode !== 'mensal') return
    let cancelled = false
    setSummaryLoading(true)
    const { from, to } = monthRange(calendarView.year, calendarView.month)
    void apiClient.analytics
      .summary({ from, to, farmId: currentFarmId ?? undefined })
      .then((data) => {
        if (cancelled) return
        setSummary(data)
      })
      .catch(() => {
        if (cancelled) return
        setSummary(null)
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [hasFarm, tab, currentFarmId, calendarView.year, calendarView.month, calendarMode])

  // Nomes dos equipamentos do escopo atual, usados nos eventos do calendário.
  useEffect(() => {
    if (!hasFarm || tab !== 'calendario') {
      setEquipment([])
      return
    }
    let cancelled = false
    setEquipment([])
    void apiClient.equipment
      .list({ farmId: currentFarmId ?? undefined, pageSize: 100 })
      .then((page) => {
        if (cancelled) return
        setEquipment(page.data)
      })
      .catch(() => {
        if (cancelled) return
        setEquipment([])
      })
    return () => {
      cancelled = true
    }
  }, [hasFarm, currentFarmId, tab])

  const offline = online === false
  const { from: periodFrom } = monthRange(calendarView.year, calendarView.month)
  const periodMonth = monthLabel(periodFrom)
  const showCalendar = tab === 'calendario' && hasFarm
  const showHistory = tab === 'historico' && hasFarm
  const showExpiring = tab === 'vencimentos' && hasFarm
  const equipmentNames = useMemo(
    () => Object.fromEntries(equipment.map((eq) => [eq.id, eq.make + ' ' + eq.model])),
    [equipment],
  )

  /** Clique no mapa: abre o mês/dia no modo Mensal. */
  const handleSelectDay = (date: string) => {
    const [year, month] = date.split('-').map(Number)
    setPendingDay(date)
    setCalendarView({ year, month: month - 1 })
    setCalendarMode('mensal')
  }

  /** Navegação do grid/agenda (mês/hoje) limpa o dia pendente vindo do mapa. */
  const handleViewChange = (next: CalendarView) => {
    setPendingDay(null)
    setCalendarView(next)
  }

  /** Troca Mensal × Mapa; ao voltar ao Mensal, esquece o dia pendente. */
  const handleModeChange = (mode: CalendarMode) => {
    if (mode === 'mensal') setPendingDay(null)
    setCalendarMode(mode)
  }

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <Reveal>
        <PageHeader
          eyebrow={ANALISES.eyebrow}
          title={ANALISES.title}
          meta={
            <>
              {offline && ANALISES.offline}
              {currentFarm && ` · ${currentFarm.name}`}
            </>
          }
        />
      </Reveal>

      <OverviewTabs />

      {/* Tabs */}
      <Reveal delay={0.05}>
        <div
          role="tablist"
          aria-label="Análises"
          className="flex gap-1.5 overflow-x-auto rounded-full border border-line bg-surface p-1"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`min-h-9 flex-1 whitespace-nowrap rounded-full px-4 text-[13.5px] font-bold transition ${
                tab === t.id
                  ? 'bg-brand-site text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink hover:bg-surface-subtle'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </Reveal>

      {/* Aviso mobile: escopo ativo da fazenda (Filtro do FarmContext). */}
      {currentFarm && (
        <Reveal delay={0.06}>
          <p className="m-0 rounded-[10px] border border-line-strong bg-surface-subtle px-4 py-3 text-[13px] font-medium text-ink-muted md:hidden">
            Você está vendo apenas {currentFarm.name}
          </p>
        </Reveal>
      )}

      {farmError && (
        <Reveal>
          <p
            role="alert"
            className="m-0 rounded-[10px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark"
          >
            {farmError}
          </p>
        </Reveal>
      )}

      {!isSignedIn ? (
        <Reveal>
          <p className="m-0 rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center text-[15px] text-ink-muted">
            {ANALISES.semEscopo}
          </p>
        </Reveal>
      ) : farmLoading ? (
        <Reveal>
          <p className="m-0 text-[15px] text-ink-muted">{ANALISES.carregando}</p>
        </Reveal>
      ) : !hasFarm ? (
        <Reveal>
          <p className="m-0 rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center text-[15px] text-ink-muted">
            {ANALISES.semEscopo}
          </p>
        </Reveal>
      ) : (
        <Reveal delay={0.09}>
          {showCalendar && (
            <>
              {/* Alternância Mensal (grid/agenda) × Mapa (heatmap de 12 meses). */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-soft">
                  {calendarMode === 'mensal' ? `Resumo de ${periodMonth}` : 'Últimos 12 meses'}
                </p>
                <div
                  role="tablist"
                  aria-label="Visualização do calendário"
                  className="flex gap-1 rounded-full border border-line bg-surface p-1"
                >
                  {CALENDAR_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      role="tab"
                      aria-selected={calendarMode === mode.id}
                      onClick={() => handleModeChange(mode.id)}
                      className={`min-h-7 whitespace-nowrap rounded-full px-3 text-[12.5px] font-bold transition ${
                        calendarMode === mode.id
                          ? 'bg-brand-site text-white shadow-sm'
                          : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {calendarMode === 'mensal' ? (
                <>
                  {/* KPIs do período (AnalyticsSummary — nunca recalculado no cliente). */}
                  <div className="mb-4 grid grid-cols-3 divide-x divide-line overflow-hidden rounded-[15px] border border-line bg-surface shadow-card">
                    <div className="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-5 sm:py-4">
                      <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-soft sm:text-[11px]">
                        Vistorias
                      </span>
                      {summaryLoading ? (
                        <span className="text-[20px] font-extrabold leading-none text-ink-muted sm:text-[22px]">…</span>
                      ) : (
                        <span className="text-[20px] font-extrabold leading-none text-ink sm:text-[22px]">
                          {summary?.totalInspections ?? '—'}
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-5 sm:py-4">
                      <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-soft sm:text-[11px]">
                        Risco médio
                      </span>
                      {summaryLoading ? (
                        <span className="text-[20px] font-extrabold leading-none text-ink-muted sm:text-[22px]">…</span>
                      ) : summary?.avgRiskScore != null ? (
                        <span
                          className="text-[20px] font-extrabold leading-none sm:text-[22px]"
                          style={{ color: scoreColor(summary.avgRiskScore) }}
                        >
                          {formatScore(summary.avgRiskScore)}
                        </span>
                      ) : (
                        <span className="text-[13px] font-bold text-ink-muted sm:text-[16px]">Sem dados</span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-col gap-1 px-3 py-3 sm:px-5 sm:py-4">
                      <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-soft sm:text-[11px]">
                        Classificação
                      </span>
                      {summaryLoading ? (
                        <span className="text-[13px] font-bold text-ink-muted sm:text-[16px]">…</span>
                      ) : summary?.avgClassification ? (
                        <Chip className="max-w-full truncate px-2 text-[11px] sm:px-3 sm:text-xs" tone={summary.avgClassification === 'CRITICO' || summary.avgClassification === 'ALTO' ? 'red' : summary.avgClassification === 'MODERADO' ? 'amber' : 'green'}>
                          {classificationLabel(summary.avgClassification)}
                        </Chip>
                      ) : (
                        <span className="text-[13px] font-bold text-ink-muted sm:text-[16px]">Sem dados</span>
                      )}
                    </div>
                  </div>

                  {eventsLoading ? (
                    <p className="m-0 text-[15px] text-ink-muted">{ANALISES.carregando}</p>
                  ) : eventsError ? (
                    <p
                      role="alert"
                      className="m-0 rounded-[13px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark"
                    >
                      {eventsError}
                    </p>
                  ) : (
                    <>
                      {events.length === 0 && (
                        <p className="mb-3 rounded-[12px] border border-dashed border-line-strong bg-surface-subtle px-4 py-3 text-[13px] text-ink-muted">
                          {ANALISES.vazio} Navegue pelo calendário para consultar outro mês.
                        </p>
                      )}
                      {/* Desktop (≥768px): calendário mensal + painel do dia. */}
                      <div className="hidden md:block">
                        <CalendarGrid
                          key={currentFarmId}
                          events={events}
                          view={calendarView}
                          onViewChange={handleViewChange}
                          equipmentNames={equipmentNames}
                          initialSelectedDate={pendingDay ?? undefined}
                        />
                      </div>
                      {/* Mobile (<768px): agenda vertical. */}
                      <div className="md:hidden">
                        <AgendaList
                          events={events}
                          equipmentNames={equipmentNames}
                          view={calendarView}
                          onViewChange={handleViewChange}
                        />
                      </div>
                    </>
                  )}
                </>
              ) : mapLoading ? (
                <p className="m-0 text-[15px] text-ink-muted">{ANALISES.carregando}</p>
              ) : mapError ? (
                <p
                  role="alert"
                  className="m-0 rounded-[13px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark"
                >
                  {mapError}
                </p>
              ) : (
                <ContributionHeatmap
                  events={mapEvents}
                  from={mapRange.from}
                  to={mapRange.to}
                  onSelectDay={handleSelectDay}
                />
              )}
            </>
          )}

          {showHistory && <InspectionHistoryPanel embedded />}

          {showExpiring && <ExpiringTab farmId={currentFarmId!} />}
        </Reveal>
      )}
    </section>
  )
}
