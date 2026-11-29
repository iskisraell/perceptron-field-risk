/**
 * inspection-history-panel.tsx — filtros e linha do tempo de vistorias.
 *
 * A Frota responde quais equipamentos existem. Este painel responde o que
 * aconteceu com eles ao longo do tempo. A listagem só renderiza detalhes que
 * passaram pela confirmação de escopo da rota de inspeções.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  apiClient,
  isApiError,
  type Equipment,
  type Inspection,
  type InspectionListParams,
  type InspectionStatus,
} from '../../lib/api'
import { collectConfirmedInspections } from '../../lib/inspection-history'
import { loadInspectionThumbnailUrls } from '../../lib/inspection-thumbnail'
import { useFarm } from '../shell/FarmContext'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Input, Select } from '../ui/Input'
import { Reveal } from '../ui/Reveal'
import { inspectionStatusLabel } from '../ui/StatusBadge'
import { InspectionTimeline } from './inspection-timeline'

const PAGE_SIZE = 20

const STATUS_OPTIONS: InspectionStatus[] = [
  'SUBMITTED',
  'PROCESSING',
  'PENDING_REVIEW',
  'APPROVED_SEAL',
  'REJECTED',
  'RE_INSPECTION_REQUESTED',
  'FAILED_UPLOAD',
  'PROCESSING_FAILED',
  'SUPERSEDED',
]

export function InspectionHistoryPanel({ embedded = false }: { embedded?: boolean }) {
  const { currentFarmId, currentFarm, loading: farmLoading } = useFarm()
  const [data, setData] = useState<Inspection[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [selectedEquipment, setSelectedEquipment] = useState('')
  const [statusFilter, setStatusFilter] = useState<InspectionStatus | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [equipmentOptions, setEquipmentOptions] = useState<Equipment[]>([])
  const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>({})
  const [thumbnailsLoading, setThumbnailsLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (farmLoading || currentFarmId == null) {
      setEquipmentOptions([])
      setSelectedEquipment('')
      return
    }

    let cancelled = false
    setEquipmentOptions([])
    setSelectedEquipment('')
    void apiClient.equipment
      .list({ farmId: currentFarmId, pageSize: 100 })
      .then((pageData) => {
        if (!cancelled) setEquipmentOptions(pageData.data)
      })
      .catch(() => {
        if (!cancelled) setEquipmentOptions([])
      })

    return () => {
      cancelled = true
    }
  }, [currentFarmId, farmLoading])

  useEffect(() => {
    let cancelled = false

    if (farmLoading || currentFarmId == null) {
      setData([])
      setTotal(0)
      setHasMore(false)
      setThumbnailUrls({})
      setError(null)
      setLoading(farmLoading)
      return () => {
        cancelled = true
      }
    }

    const farmId = currentFarmId

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params: InspectionListParams = {
          page,
          pageSize: PAGE_SIZE,
          farmId,
          equipmentId: selectedEquipment || undefined,
        }
        if (statusFilter) params.status = statusFilter
        if (from) params.from = new Date(from + 'T00:00:00').toISOString()
        if (to) params.to = new Date(to + 'T23:59:59').toISOString()

        const response = await apiClient.inspections.list(params)
        if (cancelled) return
        setTotal(response.total)
        setHasMore(response.hasMore)

        const enriched = await Promise.allSettled(response.data.map((inspection) => apiClient.inspections.get(inspection.id)))
        if (cancelled) return
        const { confirmed, hasUnrelatedFailure } = collectConfirmedInspections(response.data, enriched)
        setData(confirmed)
        if (hasUnrelatedFailure) setError('Algumas vistorias não puderam ser carregadas.')
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Falha ao carregar o histórico.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [currentFarmId, farmLoading, page, selectedEquipment, statusFilter, from, to])

  useEffect(() => {
    let cancelled = false
    setThumbnailUrls({})
    if (data.length === 0) {
      setThumbnailsLoading(false)
      return () => {
        cancelled = true
      }
    }

    setThumbnailsLoading(true)
    void loadInspectionThumbnailUrls(data)
      .then((urls) => {
        if (!cancelled) setThumbnailUrls(urls)
      })
      .finally(() => {
        if (!cancelled) setThumbnailsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [data])

  function clearFilters() {
    setPage(1)
    setSelectedEquipment('')
    setStatusFilter('')
    setFrom('')
    setTo('')
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const equipmentNames = useMemo(
    () => Object.fromEntries(equipmentOptions.map((equipment) => [equipment.id, equipment.make + ' ' + equipment.model])),
    [equipmentOptions],
  )

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {embedded && (
        <div>
          <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-brand">Histórico</span>
          <h2 className="m-0 mt-1 text-[22px] font-extrabold tracking-tight text-ink">Vistorias da fazenda</h2>
          <p className="m-0 mt-1 text-[14px] text-ink-muted">Filtre por equipamento, status ou período.</p>
        </div>
      )}

      <Reveal delay={embedded ? 0.02 : 0.06}>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="w-full sm:w-64">
            <FieldLabel label="Equipamento">
              <Select
                value={selectedEquipment}
                onChange={(event) => {
                  setPage(1)
                  setSelectedEquipment(event.target.value)
                }}
                disabled={farmLoading || equipmentOptions.length === 0}
              >
                <option value="">Todos os equipamentos</option>
                {equipmentOptions.map((equipment) => (
                  <option key={equipment.id} value={equipment.id}>{equipment.make} {equipment.model}</option>
                ))}
              </Select>
            </FieldLabel>
          </div>
          <div className="w-full sm:w-56">
            <FieldLabel label="Status">
              <Select
                value={statusFilter}
                onChange={(event) => {
                  setPage(1)
                  setStatusFilter(event.target.value as InspectionStatus | '')
                }}
              >
                <option value="">Todos</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>{inspectionStatusLabel(status)}</option>
                ))}
              </Select>
            </FieldLabel>
          </div>
          <div className="w-full sm:w-44">
            <FieldLabel label="De">
              <Input type="date" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value) }} />
            </FieldLabel>
          </div>
          <div className="w-full sm:w-44">
            <FieldLabel label="Até">
              <Input type="date" value={to} onChange={(event) => { setPage(1); setTo(event.target.value) }} />
            </FieldLabel>
          </div>
          <Button type="button" variant="ghost" onClick={clearFilters}>Limpar filtros</Button>
        </div>
      </Reveal>

      {error && (
        <p role="alert" className="m-0 rounded-[10px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">
          {error}
        </p>
      )}

      {loading ? (
        <p className="m-0 text-[15px] text-ink-muted">Carregando histórico…</p>
      ) : data.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-[15px] border border-dashed border-line-strong bg-surface-subtle px-6 py-12 text-center">
          <p className="m-0 text-[15px] text-ink-muted">Nenhuma vistoria encontrada.</p>
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>Limpar filtros</Button>
        </div>
      ) : (
        <>
          <Card className="p-4 sm:p-5 xl:p-6">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="m-0 text-[16px] font-extrabold text-ink">Vistorias registradas</h2>
                <p className="m-0 mt-1 text-[12.5px] text-ink-muted">Mais recentes primeiro. Clique em uma vistoria para abrir o detalhe.</p>
              </div>
              {embedded && currentFarm && <span className="text-[12px] font-semibold text-ink-soft">{currentFarm.name}</span>}
            </div>
            <InspectionTimeline
              inspections={data}
              equipmentNames={equipmentNames}
              thumbnailUrls={thumbnailUrls}
              thumbnailsLoading={thumbnailsLoading}
            />
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
              Anterior
            </Button>
            <span className="text-[14px] text-ink-muted">
              Página {page} de {totalPages} · {data.length} nesta página
            </span>
            <Button type="button" variant="ghost" size="sm" disabled={!hasMore} onClick={() => setPage((current) => current + 1)}>
              Próxima
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
