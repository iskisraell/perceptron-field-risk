/**
 * Dashboard.tsx — visão geral estratégica do produtor.
 *
 * A página responde às perguntas de gestão da fazenda: como estão os ativos,
 * o que precisa de atenção, quais selos estão perto da renovação e o que está
 * acontecendo nas operações. A exploração detalhada da frota vive em `/fleet`.
 *
 * O frontend é consumidor fiel: scores, classificações, tendências, selos e
 * alertas chegam do backend. As agregações exibidas aqui são leituras de
 * apresentação dos perfis carregados e sempre mostram o tamanho da amostra.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth, useUser } from '@clerk/react'
import { apiClient, type AnalyticsSummary, type ExpiringSeal, type OperationalAlert, type Operation } from '../lib/api'
import { useFarm } from '../components/shell/FarmContext'
import { useProducerFleet } from '../components/fleet/use-producer-fleet'
import { AlertsPanel } from '../components/overview/alerts-panel'
import { AttentionPanel } from '../components/overview/attention-panel'
import { ClimateRiskPanel } from '../components/overview/climate-risk-panel'
import { EvolutionPanel } from '../components/overview/evolution-panel'
import { FleetReadinessPanel } from '../components/overview/fleet-readiness-panel'
import { GeofencePanel } from '../components/overview/geofence-panel'
import { MaintenancePanel } from '../components/overview/maintenance-panel'
import { OperationsPanel } from '../components/overview/operations-panel'
import { PlantingCalendarPanel } from '../components/overview/planting-calendar-panel'
import { buildOverviewKpis } from '../components/overview/overview-kpi-strip'
import { OverviewTabs } from '../components/overview/overview-tabs'
import { buildProducerOverview } from '../components/overview/overview-data'
import { buildRiskFactors, RiskFactorsPanel } from '../components/overview/risk-factors-panel'
import { computeOperationalIndex, RiskHero } from '../components/overview/risk-hero'
import { SealRenewalPanel } from '../components/overview/seal-renewal-panel'
import { SectionNav, DASHBOARD_SECTIONS } from '../components/overview/section-nav'
import { TrendPanel } from '../components/overview/trend-panel'
import { useFarmsWeather } from '../components/overview/use-farms-weather'
import { useFleetTelemetry } from '../components/overview/use-fleet-telemetry'
import { useOverviewEvolution } from '../components/overview/use-overview-evolution'
import { Button } from '../components/ui/Button'
import { Reveal } from '../components/ui/Reveal'
import { LazyMount } from '../components/ui/LazyMount'
import { StickyKpiHeader } from '../components/ui/StickyKpiHeader'
import { COMMON, DASHBOARD } from '../lib/copy'
import { syncAll } from '../lib/offline/sync'
import { listJobs } from '../lib/offline/queue'

export function Dashboard() {
  const { isSignedIn } = useAuth()
  const { user } = useUser()
  const { currentFarmId, currentFarm, farms, viewFarmId, loading: farmLoading } = useFarm()
  // A visão geral não renderiza cartões de equipamento. As miniaturas são
  // carregadas somente em /fleet, onde o usuário realmente as vê.
  const fleet = useProducerFleet({ includeLateralPhotos: false })
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [expiringSeals, setExpiringSeals] = useState<ExpiringSeal[]>([])
  const [openAlerts, setOpenAlerts] = useState<OperationalAlert[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [insightsLoading, setInsightsLoading] = useState(true)
  const [insightsError, setInsightsError] = useState<string | null>(null)
  const [localQueueCount, setLocalQueueCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const insightsRequestId = useRef(0)

  const loadInsights = useCallback(async () => {
    const currentRequest = ++insightsRequestId.current
    const hasFarm = isSignedIn && !farmLoading && currentFarmId != null

    if (!hasFarm) {
      setSummary(null)
      setExpiringSeals([])
      setOpenAlerts([])
      setOperations([])
      setInsightsLoading(Boolean(isSignedIn && farmLoading))
      setInsightsError(null)
      return
    }

    setInsightsLoading(true)
    setInsightsError(null)
    setSummary(null)
    setExpiringSeals([])
    setOpenAlerts([])
    setOperations([])
    const results = await Promise.allSettled([
      apiClient.analytics.summary({ farmId: currentFarmId }),
      apiClient.analytics.sealsExpiring({ days: 90, farmId: currentFarmId }),
      apiClient.alerts.list({ farmId: currentFarmId, status: 'OPEN', pageSize: 8 }),
      apiClient.operations.list({ farmId: currentFarmId, pageSize: 8 }),
    ])

    if (currentRequest !== insightsRequestId.current) return

    const [summaryResult, sealsResult, alertsResult, operationsResult] = results
    let successfulRequests = 0

    if (summaryResult.status === 'fulfilled') {
      setSummary(summaryResult.value)
      successfulRequests += 1
    }
    if (sealsResult.status === 'fulfilled') {
      setExpiringSeals(sealsResult.value)
      successfulRequests += 1
    }
    if (alertsResult.status === 'fulfilled') {
      setOpenAlerts(alertsResult.value.data)
      successfulRequests += 1
    }
    if (operationsResult.status === 'fulfilled') {
      setOperations(operationsResult.value.data)
      successfulRequests += 1
    }

    if (successfulRequests === 0) setInsightsError('Não foi possível atualizar os sinais operacionais.')
    setInsightsLoading(false)
  }, [currentFarmId, farmLoading, isSignedIn])

  useEffect(() => {
    void loadInsights()
  }, [loadInsights])

  useEffect(() => {
    void refreshLocalQueue()
  }, [])

  async function refreshLocalQueue() {
    try {
      const jobs = await listJobs()
      setLocalQueueCount(jobs.filter((job) => job.status === 'PENDING' || job.status === 'SYNCING' || job.status === 'NEEDS_ATTENTION').length)
    } catch {
      setLocalQueueCount(0)
    }
  }

  async function handleSyncNow() {
    setSyncing(true)
    try {
      await syncAll()
      await Promise.all([refreshLocalQueue(), fleet.reload(), loadInsights()])
    } finally {
      setSyncing(false)
    }
  }

  const overview = useMemo(
    () => buildProducerOverview(fleet.equipment, fleet.profiles, expiringSeals, openAlerts, operations),
    [fleet.equipment, fleet.profiles, expiringSeals, openAlerts, operations],
  )
  const [evolutionRange, setEvolutionRange] = useState<{ from?: string; to?: string }>({})
  const evolution = useOverviewEvolution(evolutionRange)
  const transitEquipmentIds = useMemo(
    () => new Set(fleet.equipment.filter((item) => item.operationModeDefault === 'TRANSPORTE').map((item) => item.id)),
    [fleet.equipment],
  )
  const transitCount = useMemo(
    () => overview.activeOperations.filter((operation) => transitEquipmentIds.has(operation.equipmentId)).length,
    [overview.activeOperations, transitEquipmentIds],
  )
  const fieldCount = overview.activeOperations.length - transitCount
  const farmsWeather = useFarmsWeather(farms)
  const currentWeather = useMemo(
    () => farmsWeather.rows.find((row) => row.farmId === currentFarmId)?.state ?? null,
    [farmsWeather.rows, currentFarmId],
  )
  const telemetry = useFleetTelemetry(fleet.equipment, !fleet.loading)
  const riskFactors = useMemo(
    () => buildRiskFactors(fleet.equipment, fleet.profiles, openAlerts, currentWeather?.riskLevel ?? null, telemetry.byEquipment),
    [fleet.equipment, fleet.profiles, openAlerts, currentWeather?.riskLevel, telemetry.byEquipment],
  )
  const hasCriticalOpenAlert = openAlerts.some((alert) => alert.severity === 'CRITICAL')
  const operationalIndex = useMemo(
    () => computeOperationalIndex({
      telemetryByEquipment: telemetry.byEquipment,
      healthAverage: overview.healthAverage,
      weatherRiskLevel: currentWeather?.riskLevel ?? null,
      activeSeals: summary?.activeSeals ?? null,
      totalEquipment: overview.totalEquipment,
      hasCriticalOpenAlert,
    }),
    [telemetry.byEquipment, overview.healthAverage, currentWeather?.riskLevel, summary?.activeSeals, overview.totalEquipment, hasCriticalOpenAlert],
  )

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <SectionNav />

      <StickyKpiHeader
        title="Veja como está sua operação"
        greeting={user?.firstName ? { name: user.firstName.split(' ')[0], imageUrl: user.imageUrl } : undefined}
        kpis={buildOverviewKpis({
          overview,
          activeSeals: summary?.activeSeals ?? null,
          fleetRiskAverage: evolution.data?.points[evolution.data.points.length - 1]?.averageRiskScore ?? null,
          riskScoreHistory: (evolution.data?.points ?? []).slice(-6).map((point) => point.averageRiskScore),
          fieldCount,
          transitCount,
        })}
        loading={fleet.loading || insightsLoading || evolution.loading}
      />

      <OverviewTabs />

      {/* Bloco 1 — O que está acontecendo: índice de risco em detalhe (KPIs de atenção já ficam fixos no StickyKpiHeader acima). */}
      <div id={DASHBOARD_SECTIONS[0].id} className="scroll-mt-24">
        <Reveal delay={0.05}>
          <RiskHero
            index={operationalIndex}
            activeSeals={summary?.activeSeals ?? null}
            totalEquipment={overview.totalEquipment}
            totalKm={telemetry.totalKm}
            telemetrySampleSize={telemetry.sampleSize}
            healthDistribution={overview.healthDistribution}
            profilesLoaded={overview.profilesLoaded}
            loading={fleet.loading || insightsLoading || telemetry.loading}
          />
        </Reveal>
      </div>

      {/* Bloco 2 — clima por fazenda (mapa geral honesto vira ranking, sem GPS exato de equipamento). */}
      <div id={DASHBOARD_SECTIONS[1].id} className="scroll-mt-24 flex flex-col gap-3">
        <Reveal delay={0.09}>
          <ClimateRiskPanel
            farms={farms}
            weatherRows={farmsWeather.rows}
            loading={farmsWeather.loading}
            equipment={fleet.equipment}
          />
        </Reveal>
        {viewFarmId !== 'ALL' && (
          <Reveal delay={0.1}>
            <LazyMount
              fallback={
                <div className="min-h-[380px] rounded-[15px] border border-line bg-surface shadow-card">
                  <div className="flex min-h-[380px] flex-col items-center justify-center gap-2 p-5 text-center sm:p-6">
                    <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Calendário de plantio</p>
                    <p className="m-0 max-w-[34rem] text-[13px] text-ink-muted">Carregaremos a janela de plantio e a previsão quando você chegar nesta seção.</p>
                  </div>
                </div>
              }
            >
              <PlantingCalendarPanel farmId={viewFarmId} equipment={fleet.equipment} expiringSeals={expiringSeals} />
            </LazyMount>
          </Reveal>
        )}
      </div>

      {insightsError && (
        <Reveal>
          <p role="alert" className="m-0 rounded-[12px] border border-warning/25 bg-warning-soft px-4 py-3 text-[13.5px] font-medium text-warning-dark">
            {insightsError} A frota continua disponível, mas alguns sinais podem estar desatualizados.
          </p>
        </Reveal>
      )}

      {localQueueCount > 0 && (
        <Reveal>
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-[15px] border border-warning/30 bg-warning-soft px-5 py-4 text-warning-dark">
            <div className="min-w-0">
              <strong className="block text-[14px]">{localQueueCount} {localQueueCount === 1 ? 'vistoria salva' : 'vistorias salvas'} aguardando envio.</strong>
              <p className="m-0 mt-0.5 text-[12.5px]">{DASHBOARD.localQueueDesc}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void handleSyncNow()} disabled={syncing} className="shrink-0">
              {syncing ? 'Enviando…' : COMMON.enviarAgora}
            </Button>
          </div>
        </Reveal>
      )}

      {/* Bloco 3 — Por que + o que fazer: alertas ativos (eventos críticos destacados por severidade) e top ações recomendadas. */}
      <div id={DASHBOARD_SECTIONS[2].id} className="scroll-mt-24 flex flex-col gap-3">
        <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Por que está acontecendo · o que devo fazer</p>
        <div className="grid items-stretch gap-5 xl:grid-cols-2">
          <Reveal delay={0.1} className="min-w-0 h-full">
            <AttentionPanel overview={overview} />
          </Reveal>
          <Reveal delay={0.11} className="min-w-0 h-full">
            <SealRenewalPanel overview={overview} />
          </Reveal>
          <Reveal delay={0.12} className="min-w-0 h-full">
            <AlertsPanel overview={overview} />
          </Reveal>
          <Reveal delay={0.13} className="min-w-0 h-full">
            <MaintenancePanel equipment={fleet.equipment} profiles={fleet.profiles} telemetryKm={telemetry.totalKm} telemetrySampleSize={telemetry.sampleSize} />
          </Reveal>
        </div>
      </div>

      {/* Bloco 4 — Detalhe da frota: o porquê, para quem já sabe o quê. */}
      <div id={DASHBOARD_SECTIONS[3].id} className="scroll-mt-24 flex flex-col gap-5">
        <Reveal delay={0.15}>
          <LazyMount
            fallback={
              <div className="min-h-[300px] rounded-[15px] border border-line bg-surface shadow-card">
                <div className="flex min-h-[300px] flex-col items-center justify-center gap-2 p-5 text-center sm:p-6">
                  <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Cerca operacional</p>
                  <p className="m-0 max-w-[34rem] text-[13px] text-ink-muted">O mapa será carregado quando você abrir o detalhe da frota.</p>
                </div>
              </div>
            }
          >
            <GeofencePanel
              farmId={currentFarm?.id ?? null}
              farmName={currentFarm?.name}
              hasOutsideFenceAlert={openAlerts.some((alert) => alert.type === 'GEOFENCE')}
            />
          </LazyMount>
        </Reveal>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.08fr)_minmax(360px,0.92fr)]">
          <div className="flex min-w-0 flex-col gap-5">
            <Reveal delay={0.16}>
              <FleetReadinessPanel overview={overview} activeSeals={summary?.activeSeals ?? null} />
            </Reveal>
            <Reveal delay={0.17}>
              <RiskFactorsPanel factors={riskFactors} totalEquipment={overview.totalEquipment} />
            </Reveal>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <Reveal delay={0.18}>
              <TrendPanel overview={overview} />
            </Reveal>
            <Reveal delay={0.19}>
              <OperationsPanel overview={overview} />
            </Reveal>
          </div>
        </div>
      </div>

      {/* Bloco 5 — Tendência: como chegou até aqui, pra quem quer histórico. */}
      <div id={DASHBOARD_SECTIONS[4].id} className="scroll-mt-24">
        <Reveal delay={0.21}>
          <EvolutionPanel state={evolution} range={evolutionRange} onRangeChange={setEvolutionRange} />
        </Reveal>
      </div>

      {fleet.error && (
        <Reveal>
          <p role="alert" className="m-0 rounded-[12px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">{fleet.error}</p>
        </Reveal>
      )}
    </section>
  )
}
