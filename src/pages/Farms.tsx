/**
 * Farms.tsx — "Minhas fazendas" (RURAL_USER), rota `/farms`.
 *
 * Visão executiva de todas as fazendas do produtor de uma vez, com filtros
 * por tipo de máquina e estado. Cada card é um resumo (fatos já servidos pela
 * API, só agrupados por fazenda em `buildFarmOverviews`); o clique abre o
 * drill-down de uma fazenda em `/dashboard` (que já existe).
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@clerk/react'
import { apiClient, type ExpiringSeal, type OperationalAlert, type Operation, type OperationMode } from '../lib/api'
import { useFarm } from '../components/shell/FarmContext'
import { useProducerFleet } from '../components/fleet/use-producer-fleet'
import { FarmCard } from '../components/farms/farm-card'
import { buildFarmOverviews, distinctEquipmentTypes, distinctFarmUFs } from '../components/farms/farms-data'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'
import { Button } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { FieldLabel, Select } from '../components/ui/Input'

interface Filters {
  type: string
  uf: string
  mode: OperationMode | ''
}

const EMPTY_FILTERS: Filters = { type: '', uf: '', mode: '' }

export function Farms() {
  const { isSignedIn } = useAuth()
  const { farms, loading: farmsLoading, setCurrentFarmId } = useFarm()
  const fleet = useProducerFleet({ includeLateralPhotos: false })
  const navigate = useNavigate()

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [expiringSeals, setExpiringSeals] = useState<ExpiringSeal[]>([])
  const [openAlerts, setOpenAlerts] = useState<OperationalAlert[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [insightsLoading, setInsightsLoading] = useState(true)
  const [insightsError, setInsightsError] = useState<string | null>(null)

  useEffect(() => {
    if (!isSignedIn) {
      setInsightsLoading(false)
      return
    }
    let cancelled = false
    setInsightsLoading(true)
    setInsightsError(null)
    void Promise.allSettled([
      apiClient.analytics.sealsExpiring({ days: 90 }),
      apiClient.alerts.list({ status: 'OPEN', pageSize: 100 }),
      apiClient.operations.list({ pageSize: 100 }),
    ]).then(([sealsResult, alertsResult, operationsResult]) => {
      if (cancelled) return
      let ok = 0
      if (sealsResult.status === 'fulfilled') {
        setExpiringSeals(sealsResult.value)
        ok += 1
      }
      if (alertsResult.status === 'fulfilled') {
        setOpenAlerts(alertsResult.value.data)
        ok += 1
      }
      if (operationsResult.status === 'fulfilled') {
        setOperations(operationsResult.value.data)
        ok += 1
      }
      if (ok === 0) setInsightsError('Não foi possível atualizar os sinais operacionais.')
      setInsightsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [isSignedIn])

  const equipmentTypes = useMemo(() => distinctEquipmentTypes(fleet.equipment), [fleet.equipment])
  const farmUFs = useMemo(() => distinctFarmUFs(farms), [farms])

  const filteredEquipment = useMemo(
    () =>
      fleet.equipment.filter((item) => {
        if (filters.type && (item.type ?? '') !== filters.type) return false
        if (filters.mode && item.operationModeDefault !== filters.mode) return false
        return true
      }),
    [fleet.equipment, filters.type, filters.mode],
  )

  const visibleFarms = useMemo(() => farms.filter((farm) => !filters.uf || farm.uf === filters.uf), [farms, filters.uf])

  const farmOverviews = useMemo(
    () => buildFarmOverviews(visibleFarms, filteredEquipment, fleet.profiles, expiringSeals, openAlerts, operations),
    [visibleFarms, filteredEquipment, fleet.profiles, expiringSeals, openAlerts, operations],
  )

  const hasFilters = filters.type !== '' || filters.uf !== '' || filters.mode !== ''
  const visibleOverviews = hasFilters ? farmOverviews.filter((item) => item.overview.totalEquipment > 0) : farmOverviews

  const loading = farmsLoading || fleet.loading || insightsLoading
  const noFarmsAtAll = !loading && farms.length === 0

  function openFarm(farmId: string) {
    setCurrentFarmId(farmId)
    navigate('/dashboard')
  }

  return (
    <section className="flex min-w-0 flex-col gap-5 overflow-x-clip">
      <Reveal>
        <PageHeader
          eyebrow="Produtor · Fazendas"
          title="Minhas fazendas"
          meta={`${farms.length} ${farms.length === 1 ? 'fazenda cadastrada' : 'fazendas cadastradas'}`}
          actions={
            <Button to="/onboarding?novo=1" size="sm">
              <Icon name="add" className="text-[17px]" />
              Nova fazenda
            </Button>
          }
        />
      </Reveal>

      <Reveal delay={0.04}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-[220px]">
            <FieldLabel label="Tipo de máquina">
              <Select value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))} disabled={equipmentTypes.length === 0}>
                <option value="">Todos os tipos</option>
                {equipmentTypes.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </Select>
            </FieldLabel>
          </div>

          <div className="w-full sm:w-[160px]">
            <FieldLabel label="Estado">
              <Select value={filters.uf} onChange={(e) => setFilters((f) => ({ ...f, uf: e.target.value }))} disabled={farmUFs.length === 0}>
                <option value="">Todos os estados</option>
                {farmUFs.map((uf) => (
                  <option key={uf} value={uf}>{uf}</option>
                ))}
              </Select>
            </FieldLabel>
          </div>

          <div className="w-full sm:w-[180px]">
            <FieldLabel label="Modo">
              <Select value={filters.mode} onChange={(e) => setFilters((f) => ({ ...f, mode: e.target.value as OperationMode | '' }))}>
                <option value="">Campo e trânsito</option>
                <option value="CAMPO">Campo</option>
                <option value="TRANSPORTE">Trânsito</option>
              </Select>
            </FieldLabel>
          </div>

          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={() => setFilters(EMPTY_FILTERS)} className="mb-1">
              Limpar filtros
            </Button>
          )}
        </div>
      </Reveal>

      {insightsError && (
        <Reveal>
          <p role="alert" className="m-0 rounded-[12px] border border-warning/25 bg-warning-soft px-4 py-3 text-[13.5px] font-medium text-warning-dark">
            {insightsError}
          </p>
        </Reveal>
      )}

      {fleet.error && (
        <Reveal>
          <p role="alert" className="m-0 rounded-[12px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">{fleet.error}</p>
        </Reveal>
      )}

      {loading ? (
        <Reveal><p className="m-0 text-[15px] text-ink-muted">Carregando fazendas…</p></Reveal>
      ) : noFarmsAtAll ? (
        <Reveal>
          <div className="flex flex-col items-center gap-4 rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center">
            <p className="m-0 text-[15px] text-ink-muted">Nenhuma fazenda cadastrada ainda.</p>
            <Button to="/onboarding?novo=1">
              <Icon name="add" className="text-[17px]" />
              Cadastrar primeira fazenda
            </Button>
          </div>
        </Reveal>
      ) : visibleOverviews.length === 0 ? (
        <Reveal>
          <div className="rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center">
            <p className="m-0 text-[15px] text-ink-muted">Nenhuma fazenda corresponde aos filtros selecionados.</p>
          </div>
        </Reveal>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4">
          {visibleOverviews.map((item, index) => (
            <Reveal key={item.farm.id} delay={Math.min(index * 0.04, 0.3)}>
              <FarmCard item={item} hasGeofence={item.farm.hasGeofence ?? null} onOpen={openFarm} />
            </Reveal>
          ))}
        </div>
      )}
    </section>
  )
}
