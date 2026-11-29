/**
 * Fleet.tsx — visão operacional detalhada da frota do produtor.
 *
 * A página concentra busca, filtros e os cards por equipamento (perfil de saúde,
 * selo e tendência). A visão geral estratégica fica em `/dashboard`.
 */
import { useEffect, useMemo, useState } from 'react'
import { useUser } from '@clerk/react'
import { useFarm } from '../components/shell/FarmContext'
import { OverviewTabs } from '../components/overview/overview-tabs'
import { AssetInsightsGrid, buildAssetInsights, groupByOperationMode } from '../components/fleet/asset-insights'
import { EquipmentCard } from '../components/fleet/equipment-card'
import { useProducerFleet } from '../components/fleet/use-producer-fleet'
import { useFleetTelemetry } from '../components/overview/use-fleet-telemetry'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { FieldLabel, Input, Select } from '../components/ui/Input'
import { Reveal } from '../components/ui/Reveal'
import { Icon } from '../components/ui/Icon'
import { StickyKpiHeader, type HeaderKpi } from '../components/ui/StickyKpiHeader'
import { equipmentStatusLabel } from '../components/ui/StatusBadge'
import type { EquipmentStatus, Farm } from '../lib/api'
import { ROLES } from '../lib/roles'
import { DASHBOARD } from '../lib/copy'

const PENDING_STATUSES: EquipmentStatus[] = ['NEEDS_INITIAL_INSPECTION', 'PENDING_REVIEW', 'REJECTED', 'RE_INSPECTION_REQUESTED', 'SEAL_EXPIRED']

type FleetViewMode = 'grid' | 'list'

const FLEET_VIEW_STORAGE_KEY = 'sompo:fleet-view'

const STATUS_OPTIONS: EquipmentStatus[] = [
  'NEEDS_INITIAL_INSPECTION',
  'PENDING_REVIEW',
  'APPROVED_SEAL',
  'REJECTED',
  'RE_INSPECTION_REQUESTED',
  'SEAL_EXPIRED',
]

export function Fleet() {
  const { user } = useUser()
  const { currentFarm, farms } = useFarm()
  const role = user?.publicMetadata?.role
  const isProducer = role === ROLES.RURAL_USER
  const isReviewer = role === ROLES.SOMPO_REVIEWER
  // Operador e revisor carregam todo o escopo do papel (fazendas atribuídas / por
  // cliente); o produtor segue preso à fazenda atual do FarmContext (S4).
  const fleet = useProducerFleet({ farmIdOverride: role && !isProducer ? null : undefined })
  const telemetry = useFleetTelemetry(fleet.equipment, !fleet.loading)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<EquipmentStatus | ''>('')
  const [clientKey, setClientKey] = useState('')
  const [viewMode, setViewMode] = useState<FleetViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(FLEET_VIEW_STORAGE_KEY)
      return saved === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })

  useEffect(() => {
    try {
      window.localStorage.setItem(FLEET_VIEW_STORAGE_KEY, viewMode)
    } catch {
      // A preferência visual não deve impedir o carregamento da frota.
    }
  }, [viewMode])

  // Segmentação por cliente do revisor: cada organização agrupa as fazendas que
  // o revisor já acessa. O rótulo usa só nomes reais de fazenda do payload (S4).
  const clientGroups = useMemo(() => {
    const byOrg = new Map<string, Farm[]>()
    for (const farm of farms) {
      const key = farm.organizationId ?? `farm:${farm.id}`
      const bucket = byOrg.get(key)
      if (bucket) bucket.push(farm)
      else byOrg.set(key, [farm])
    }
    return [...byOrg.entries()].map(([key, groupedFarms]) => ({
      key,
      farmIds: groupedFarms.map((farm) => farm.id),
      label: groupedFarms.map((farm) => farm.name).join(' · '),
    }))
  }, [farms])

  const selectedClient = clientGroups.find((group) => group.key === clientKey) ?? null
  const clientFarmIds = useMemo(
    () => (isReviewer && selectedClient ? new Set(selectedClient.farmIds) : null),
    [isReviewer, selectedClient],
  )

  useEffect(() => {
    // Um cliente selecionado que sumiu do escopo não pode continuar filtrando a frota.
    if (clientKey && !clientGroups.some((group) => group.key === clientKey)) setClientKey('')
  }, [clientKey, clientGroups])

  const filteredEquipment = useMemo(() => {
    const query = search.trim().toLowerCase()
    return fleet.equipment.filter((equipment) => {
      if (clientFarmIds && (!equipment.currentFarmId || !clientFarmIds.has(equipment.currentFarmId))) return false
      if (statusFilter && equipment.status !== statusFilter) return false
      if (!query) return true
      return `${equipment.make} ${equipment.model} ${equipment.serialNumber}`.toLowerCase().includes(query)
    })
  }, [clientFarmIds, fleet.equipment, search, statusFilter])

  const { campo, transporte } = useMemo(() => groupByOperationMode(fleet.equipment), [fleet.equipment])
  const campoInsights = useMemo(
    () => buildAssetInsights(campo, fleet.profiles, telemetry.byEquipment),
    [campo, fleet.profiles, telemetry.byEquipment],
  )
  const transporteInsights = useMemo(
    () => buildAssetInsights(transporte, fleet.profiles, telemetry.byEquipment),
    [transporte, fleet.profiles, telemetry.byEquipment],
  )

  const withSeal = fleet.equipment.filter((equipment) => equipment.status === 'APPROVED_SEAL').length
  const pending = fleet.equipment.filter((equipment) => PENDING_STATUSES.includes(equipment.status)).length
  const scopeInfo = isReviewer
    ? selectedClient ? `no cliente ${selectedClient.label}` : 'todos os clientes'
    : currentFarm ? `no escopo de ${currentFarm.name}` : 'no seu escopo'
  const fleetKpis: HeaderKpi[] = [
    {
      id: 'equipamentos',
      label: 'Equipamentos',
      value: String(fleet.totalEquipments),
      info: scopeInfo,
      icon: 'agriculture',
      tone: 'brand',
    },
    {
      id: 'selo-ativo',
      label: 'Com selo ativo',
      value: String(withSeal),
      info: `de ${fleet.totalEquipments} equipamentos`,
      icon: 'verified',
      tone: 'success',
    },
    {
      id: 'pendencias',
      label: 'Pendências',
      value: String(pending),
      info: 'vistoria pendente, rejeitada ou selo vencido',
      icon: 'warning',
      tone: pending > 0 ? 'warning' : 'success',
    },
  ]

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <StickyKpiHeader
        title={isProducer ? 'Sua frota, equipamento por equipamento' : isReviewer ? 'Frota por cliente, equipamento por equipamento' : 'Frota das fazendas atribuídas a você'}
        greeting={user?.firstName ? { name: user.firstName.split(' ')[0], imageUrl: user.imageUrl } : undefined}
        kpis={fleetKpis}
        loading={fleet.loading}
      />

      {isProducer && <OverviewTabs />}

      {!fleet.loading && fleet.equipment.length > 0 && (
        <Reveal delay={0.035}>
          <div className="flex min-w-0 flex-col gap-3">
            <div>
              <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">03 · Ativos</p>
              <h2 className="m-0 mt-1 text-[17px] font-extrabold tracking-tight text-ink">Quais máquinas e caminhões precisam de atenção?</h2>
            </div>

            {campo.length > 0 && (
              <div className="flex min-w-0 flex-col gap-2.5">
                <p className="m-0 flex items-center gap-1.5 text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
                  <Icon name="agriculture" className="text-[15px]" /> Máquinas agrícolas · {campo.length}
                </p>
                <AssetInsightsGrid insights={campoInsights} />
              </div>
            )}

            {transporte.length > 0 && (
              <div className="flex min-w-0 flex-col gap-2.5">
                <p className="m-0 flex items-center gap-1.5 text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
                  <Icon name="local_shipping" className="text-[15px]" /> Caminhões · {transporte.length}
                </p>
                <AssetInsightsGrid insights={transporteInsights} />
              </div>
            )}
          </div>
        </Reveal>
      )}

      <Reveal delay={0.04}>
        <Card className="p-4 sm:p-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <Input
                placeholder={DASHBOARD.buscarPlaceholder}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Buscar equipamento"
              />
            </div>
            <FieldLabel label={DASHBOARD.status}>
              <Select className="min-w-[210px]" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as EquipmentStatus | '')}>
                <option value="">Todos os status</option>
                {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{equipmentStatusLabel(status)}</option>)}
              </Select>
            </FieldLabel>
            {isReviewer && clientGroups.length > 0 && (
              <FieldLabel label="Cliente">
                <Select className="min-w-[220px]" value={clientKey} onChange={(event) => setClientKey(event.target.value)}>
                  <option value="">Todos os clientes</option>
                  {clientGroups.map((group) => <option key={group.key} value={group.key}>{group.label}</option>)}
                </Select>
              </FieldLabel>
            )}
            {isProducer && <Button to="/history" variant="ghost" className="shrink-0">{DASHBOARD.historicoLink}</Button>}
          </div>
        </Card>
      </Reveal>

      {fleet.error && (
        <Reveal>
          <p role="alert" className="m-0 rounded-[12px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">{fleet.error}</p>
        </Reveal>
      )}

      {fleet.loading ? (
        <Reveal><p className="m-0 text-[15px] text-ink-muted">Carregando frota…</p></Reveal>
      ) : filteredEquipment.length === 0 ? (
        <Reveal>
          <div className="rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center">
            <p className="m-0 text-[15px] text-ink-muted">{fleet.equipment.length === 0 ? DASHBOARD.frotaVazia : 'Nada encontrado para esses filtros.'}</p>
            {fleet.equipment.length === 0 && isProducer && <Button to="/wizard" className="mt-4">{DASHBOARD.primeiraVistoria}</Button>}
          </div>
        </Reveal>
      ) : (
        <>
          <Reveal delay={0.06}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="m-0 text-[13px] font-semibold text-ink-muted">{filteredEquipment.length} {filteredEquipment.length === 1 ? 'equipamento encontrado' : 'equipamentos encontrados'}</p>
              <div className="flex flex-wrap items-center justify-end gap-3">
                {fleet.hasMore && <p className="m-0 text-[12px] font-semibold text-ink-soft">Mostrando os primeiros {fleet.equipment.length} equipamentos.</p>}
                <div className="inline-flex rounded-full border border-line-strong bg-surface-subtle p-1" role="group" aria-label="Modo de visualização">
                  {(['grid', 'list'] as const).map((mode) => {
                    const active = viewMode === mode
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-label={mode === 'grid' ? 'Mostrar em grade' : 'Mostrar em lista'}
                        aria-pressed={active}
                        onClick={() => setViewMode(mode)}
                        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold transition ${active ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink'}`}
                      >
                        <Icon name={mode === 'grid' ? 'grid_view' : 'list_alt'} className="text-[18px]" />
                        <span className="hidden sm:inline">{mode === 'grid' ? 'Grade' : 'Lista'}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </Reveal>
          <div className={viewMode === 'grid' ? 'grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3.5' : 'flex flex-col gap-3'}>
            {filteredEquipment.map((equipment, index) => (
              <Reveal key={equipment.id} delay={Math.min(index * 0.04, 0.3)}>
                <EquipmentCard
                  equipment={equipment}
                  profile={fleet.profiles[equipment.id] ?? null}
                  profileLoading={fleet.profilesLoading}
                  latestThumbnailUrl={fleet.latestThumbnailUrls[equipment.id]}
                  thumbnailLoading={fleet.thumbnailsLoading}
                  view={viewMode}
                />
              </Reveal>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
