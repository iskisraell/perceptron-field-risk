/**
 * Turn.tsx — posto de comando do operador de campo.
 *
 * O turno é uma superfície operacional: uma ação primária por equipamento,
 * feedback imediato, estado canônico vindo da API e alertas acionáveis.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  apiClient,
  isApiError,
  type Equipment,
  type MeterReading,
  type Operation,
  type OperationalAlert,
} from '../lib/api'
import {
  createDemoSignal,
  DEMO_ALERT_SOURCE,
  fixtureTelemetrySnapshot,
  isSimulatedAlert,
  telemetrySnapshot,
  type FieldWeatherContext,
  type SignalTelemetry,
} from '../lib/field-demo-signals'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Chip, type ChipTone } from '../components/ui/Chip'
import { FieldLabel, Input } from '../components/ui/Input'
import { Icon } from '../components/ui/Icon'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'
import { ROLES_LABEL } from '../lib/copy'
import { formatDateTime } from '../lib/format'

const OPEN_OPERATION_STATUSES: Operation['status'][] = ['START_PENDING', 'ACTIVE', 'PAUSED']

const OPERATION_TONE: Record<Operation['status'], ChipTone> = {
  START_PENDING: 'brand',
  ACTIVE: 'green',
  PAUSED: 'amber',
  FINISHED: 'neutral',
  CANCELLED: 'neutral',
}

const OPERATION_LABEL: Record<Operation['status'], string> = {
  START_PENDING: 'Confirmando início',
  ACTIVE: 'Em operação',
  PAUSED: 'Pausado',
  FINISHED: 'Finalizado',
  CANCELLED: 'Cancelado',
}

const ALERT_TYPE_LABEL: Record<OperationalAlert['type'], string> = {
  TELEMETRY: 'Telemetria',
  CLIMATE: 'Clima',
  HYDRIC: 'Hídrico',
  GEOFENCE: 'Cerca operacional',
  SYSTEM: 'Sistema',
}

const ALERT_SEVERITY_LABEL: Record<OperationalAlert['severity'], string> = {
  INFO: 'Informativo',
  WARNING: 'Atenção',
  CRITICAL: 'Crítico',
}

const ALERT_SEVERITY_TONE: Record<OperationalAlert['severity'], ChipTone> = {
  INFO: 'neutral',
  WARNING: 'amber',
  CRITICAL: 'red',
}

function isOpenOperation(operation: Operation): boolean {
  return OPEN_OPERATION_STATUSES.includes(operation.status)
}

function elapsedSeconds(fromIso: string | null | undefined, now: Date): number {
  if (!fromIso) return 0
  const start = new Date(fromIso).getTime()
  if (Number.isNaN(start)) return 0
  return Math.max(0, Math.floor((now.getTime() - start) / 1000))
}

function formatElapsed(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  return [h, m, s].map((value) => String(value).padStart(2, '0')).join(':')
}

function equipmentName(equipment?: Equipment | null, operation?: Operation | null): string {
  if (equipment) return `${equipment.make} ${equipment.model}`
  if (operation?.equipment) return `${operation.equipment.make} ${operation.equipment.model}`
  return 'Equipamento'
}

function makeIdempotencyKey(prefix: string): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return `${prefix}-${globalThis.crypto.randomUUID()}`
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function mostRecent(first: Operation, second: Operation): Operation {
  const firstTime = new Date(first.updatedAt || first.createdAt).getTime()
  const secondTime = new Date(second.updatedAt || second.createdAt).getTime()
  return secondTime > firstTime ? second : first
}

function mergeOperation(current: Operation[], next: Operation): Operation[] {
  const existing = current.find((operation) => operation.id === next.id)
  if (existing) return current.map((operation) => (operation.id === next.id ? next : operation))
  return [next, ...current]
}

function historyGroups(operations: Operation[]): Array<{ operation: Operation; count: number }> {
  const groups = new Map<string, { operation: Operation; count: number }>()
  const closed = operations
    .filter((operation) => operation.status === 'FINISHED' || operation.status === 'CANCELLED')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  for (const operation of closed) {
    // Registros criados no mesmo minuto para o mesmo equipamento são agrupados
    // para não transformar um incidente de repetição em onze cartões idênticos.
    const minute = operation.createdAt.slice(0, 16)
    const key = `${operation.equipmentId}:${minute}`
    const group = groups.get(key)
    if (group) group.count += 1
    else groups.set(key, { operation, count: 1 })
  }
  return Array.from(groups.values()).slice(0, 8)
}

export function Turn() {
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [operations, setOperations] = useState<Operation[]>([])
  const [readings, setReadings] = useState<MeterReading[]>([])
  const [alerts, setAlerts] = useState<OperationalAlert[]>([])
  const [operationAlerts, setOperationAlerts] = useState<OperationalAlert[]>([])
  const [weather, setWeather] = useState<FieldWeatherContext | null>(null)
  const [telemetry, setTelemetry] = useState<SignalTelemetry | null>(null)
  const [telemetryLoading, setTelemetryLoading] = useState(false)
  const [simulatedAlerts, setSimulatedAlerts] = useState<OperationalAlert[]>([])
  const [demoEnabled, setDemoEnabled] = useState(true)
  const [demoTick, setDemoTick] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [pendingActions, setPendingActions] = useState<Record<string, boolean>>({})
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(null)
  const [selectedOperationId, setSelectedOperationId] = useState<string | null>(null)
  const [readingInput, setReadingInput] = useState('')
  const [now, setNow] = useState(() => new Date())
  const mounted = useRef(true)
  const requestSequence = useRef(0)
  const signalContextSequence = useRef(0)
  const startKeys = useRef(new Map<string, string>())
  const actionLocks = useRef(new Set<string>())

  const load = useCallback(async (silent = false) => {
    const sequence = ++requestSequence.current
    if (!silent) setLoading(true)
    else setRefreshing(true)

    const results = await Promise.allSettled([
      apiClient.equipment.list({ pageSize: 50 }),
      apiClient.operations.list({ pageSize: 50 }),
      apiClient.meterReadings.list({ pageSize: 12 }),
      apiClient.alerts.list({ status: 'OPEN', pageSize: 50 }),
    ])

    if (!mounted.current || sequence !== requestSequence.current) return

    const [equipmentResult, operationsResult, readingsResult, alertsResult] = results
    let successful = 0

    if (equipmentResult.status === 'fulfilled') {
      setEquipment(equipmentResult.value.data)
      successful += 1
    }
    if (operationsResult.status === 'fulfilled') {
      setOperations(operationsResult.value.data)
      successful += 1
    }
    if (readingsResult.status === 'fulfilled') {
      setReadings(readingsResult.value.data)
      successful += 1
    }
    if (alertsResult.status === 'fulfilled') {
      setAlerts(alertsResult.value.data)
      successful += 1
    }

    if (successful === 0) {
      const failure = results.find((result) => result.status === 'rejected')
      setError(failure?.status === 'rejected' && isApiError(failure.reason) ? failure.reason.message : 'Falha ao carregar o turno.')
    } else {
      setError(null)
    }
    setLoading(false)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
    }
  }, [load])

  const openOperations = useMemo(
    () => operations.filter(isOpenOperation).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [operations],
  )

  const operationByEquipment = useMemo(() => {
    const map = new Map<string, Operation>()
    for (const operation of openOperations) {
      const current = map.get(operation.equipmentId)
      if (!current) map.set(operation.equipmentId, operation)
      else map.set(operation.equipmentId, mostRecent(current, operation))
    }
    return map
  }, [openOperations])

  const activeOperations = useMemo(
    () => Array.from(operationByEquipment.values()).filter((operation) => operation.status === 'ACTIVE' || operation.status === 'PAUSED'),
    [operationByEquipment],
  )
  const active = useMemo(
    () => activeOperations.find((operation) => operation.id === selectedOperationId) ?? activeOperations[0] ?? null,
    [activeOperations, selectedOperationId],
  )
  const pendingStart = useMemo(
    () => Array.from(operationByEquipment.values()).find((operation) => operation.status === 'START_PENDING') ?? null,
    [operationByEquipment],
  )
  const currentOperation = active ?? pendingStart
  const activeId = active?.id ?? null
  const activeFarmId = active?.farmId ?? null
  const activeEquipmentId = active?.equipmentId ?? null
  const activeEquipment = equipment.find((item) => item.id === activeEquipmentId) ?? null

  const allAlerts = useMemo(() => {
    const map = new Map<string, OperationalAlert>()
    for (const alert of [...alerts, ...operationAlerts, ...simulatedAlerts]) {
      if (alert.status !== 'RESOLVED') map.set(alert.id, alert)
    }
    return Array.from(map.values()).sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
  }, [alerts, operationAlerts, simulatedAlerts])

  const history = useMemo(() => historyGroups(operations), [operations])
  const duplicateHistoryCount = useMemo(() => history.reduce((total, group) => total + Math.max(0, group.count - 1), 0), [history])
  const activeElapsed = active
    ? active.status === 'ACTIVE'
      ? elapsedSeconds(active.startedAt ?? active.updatedAt, now)
      : elapsedSeconds(active.pausedAt ?? active.startedAt ?? active.updatedAt, now)
    : 0

  const loadOperationAlerts = useCallback(async (operationId: string | null) => {
    if (!operationId) {
      setOperationAlerts([])
      return
    }
    try {
      const result = await apiClient.alerts.byOperation(operationId, { pageSize: 50 })
      if (mounted.current) setOperationAlerts(result.data)
    } catch {
      // O feed geral continua disponível mesmo quando o endpoint contextual falha.
    }
  }, [])

  const refreshSignalContext = useCallback(async (equipmentId: string, farmId: string | null, fallbackEquipment: Equipment | null) => {
    const sequence = ++signalContextSequence.current
    setTelemetryLoading(true)
    const results = await Promise.allSettled([
      apiClient.equipment.telemetry(equipmentId),
      farmId ? apiClient.context.weather(farmId) : Promise.resolve(null),
    ])

    if (!mounted.current || sequence !== signalContextSequence.current) return

    const receivedAt = new Date().toISOString()
    const [telemetryResult, weatherResult] = results
    if (telemetryResult.status === 'fulfilled') {
      setTelemetry(telemetrySnapshot(telemetryResult.value, fallbackEquipment, receivedAt))
    } else {
      setTelemetry(fixtureTelemetrySnapshot(fallbackEquipment, receivedAt, 'A API de telemetria não respondeu neste momento.'))
    }
    if (weatherResult.status === 'fulfilled') setWeather(weatherResult.value)
    else setWeather(null)
    setTelemetryLoading(false)
  }, [])

  useEffect(() => {
    void loadOperationAlerts(activeId)
    if (!activeId || !activeEquipmentId) {
      signalContextSequence.current += 1
      setWeather(null)
      setTelemetry(null)
      setTelemetryLoading(false)
      return
    }
    void refreshSignalContext(activeEquipmentId, activeFarmId, activeEquipment)
    const timer = window.setInterval(() => {
      void refreshSignalContext(activeEquipmentId, activeFarmId, activeEquipment)
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [activeId, activeEquipmentId, activeFarmId, activeEquipment, loadOperationAlerts, refreshSignalContext])

  useEffect(() => {
    setSimulatedAlerts([])
    setDemoTick(0)
  }, [activeId, activeEquipmentId])

  useEffect(() => {
    if (!activeId || !active || !activeEquipment || active.status !== 'ACTIVE' || !demoEnabled) return
    const signal = createDemoSignal({
      operation: active,
      equipment: activeEquipment,
      telemetry: telemetry ?? fixtureTelemetrySnapshot(activeEquipment, new Date().toISOString()),
      context: weather,
      tick: demoTick,
      occurredAt: new Date().toISOString(),
    })
    setSimulatedAlerts((current) => current.some((item) => item.id === signal.id) ? current : [signal, ...current].slice(0, 5))
  }, [activeId, active, activeEquipment, demoEnabled, demoTick, telemetry, weather])

  useEffect(() => {
    if (!activeId || active?.status !== 'ACTIVE' || !demoEnabled) return
    const timer = window.setInterval(() => setDemoTick((current) => current + 1), 8_000)
    return () => window.clearInterval(timer)
  }, [activeId, active?.status, demoEnabled])

  useEffect(() => {
    if (!activeId) return
    const timer = window.setInterval(() => {
      void loadOperationAlerts(activeId)
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [activeId, loadOperationAlerts])

  function isPending(action: string): boolean {
    return pendingActions[action] === true
  }

  function setActionPending(action: string, value: boolean): void {
    setPendingActions((current) => ({ ...current, [action]: value }))
  }

  async function runAction(action: string, fn: () => Promise<unknown>, success: string): Promise<boolean> {
    // O ref fecha a janela entre dois toques antes que o próximo render
    // reflita `pendingActions`. O estado continua sendo a fonte visual.
    if (actionLocks.current.has(action)) return false
    actionLocks.current.add(action)
    setActionPending(action, true)
    setActionError(null)
    setActionMessage(null)
    try {
      await fn()
      await load(true)
      setActionMessage(success)
    } catch (err) {
      if (isApiError(err) && (err.code === 'STATE_CONFLICT' || err.code === 'IDEMPOTENCY_CONFLICT')) await load(true)
      setActionError(isApiError(err) ? err.message : 'Não foi possível concluir a ação.')
    } finally {
      setActionPending(action, false)
      actionLocks.current.delete(action)
    }
    return true
  }

  async function beginEquipment(eq: Equipment): Promise<void> {
    const farmId = eq.currentFarmId
    if (!farmId) {
      setActionError('Equipamento sem fazenda atribuída.')
      return
    }
    const action = `start:${eq.id}`
    const key = startKeys.current.get(eq.id) ?? makeIdempotencyKey(`operation-start-${eq.id}`)
    startKeys.current.set(eq.id, key)

    const executed = await runAction(
      action,
      async () => {
        const operation = await apiClient.operations.begin({ farmId, equipmentId: eq.id }, key)
        setOperations((current) => mergeOperation(current, operation))
      },
      `${equipmentName(eq)} entrou em operação.`,
    )
    if (executed) startKeys.current.delete(eq.id)
  }

  async function updateOperation(operation: Operation, action: 'pause' | 'resume' | 'finish'): Promise<void> {
    const key = `${action}:${operation.id}`
    const name = equipmentName(null, operation)
    await runAction(
      key,
      async () => {
        const idempotencyKey = makeIdempotencyKey(`operation-${action}-${operation.id}`)
        const next = action === 'pause'
          ? await apiClient.operations.pause(operation.id, idempotencyKey)
          : action === 'resume'
            ? await apiClient.operations.resume(operation.id, idempotencyKey)
            : await apiClient.operations.finish(operation.id, {}, idempotencyKey)
        setOperations((current) => mergeOperation(current, next))
      },
      action === 'pause' ? `${name} foi pausado.` : action === 'resume' ? `${name} foi retomado.` : `${name} foi finalizado.`,
    )
  }

  async function submitReading(operation: Operation): Promise<void> {
    const value = Number(readingInput)
    if (!Number.isFinite(value) || value < 0) {
      setActionError('Informe uma leitura de horímetro válida.')
      return
    }
    await runAction(
      `reading:${operation.id}`,
      async () => {
        await apiClient.meterReadings.create({
          equipmentId: operation.equipmentId,
          operationId: operation.id,
          valueHours: value,
          capturedAt: new Date().toISOString(),
          source: 'APP_CAPTURED',
        }, makeIdempotencyKey(`meter-reading-${operation.equipmentId}`))
        setReadingInput('')
      },
      'Leitura de horímetro registrada.',
    )
  }

  async function refreshContext(): Promise<void> {
    if (!activeId || !activeFarmId || !activeEquipmentId) return
    await runAction(
      `context:${activeFarmId}`,
      async () => {
        await apiClient.context.refresh({ farmId: activeFarmId, operationId: activeId })
        await refreshSignalContext(activeEquipmentId, activeFarmId, activeEquipment)
      },
      'Clima e dados hídricos atualizados.',
    )
  }

  function focusEquipmentAlerts(equipmentId: string): void {
    setSelectedEquipmentId(equipmentId)
    window.setTimeout(() => document.getElementById('alertas-operacionais')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  async function updateAlert(alert: OperationalAlert, action: 'acknowledge' | 'resolve'): Promise<void> {
    if (isSimulatedAlert(alert)) return
    await runAction(
      `alert:${action}:${alert.id}`,
      async () => {
        const updated = action === 'acknowledge' ? await apiClient.alerts.acknowledge(alert.id) : await apiClient.alerts.resolve(alert.id)
        const apply = (items: OperationalAlert[]) => action === 'resolve'
          ? items.filter((item) => item.id !== alert.id)
          : items.map((item) => (item.id === alert.id ? updated : item))
        setAlerts(apply)
        setOperationAlerts(apply)
      },
      action === 'acknowledge' ? 'Alerta reconhecido.' : 'Alerta resolvido.',
    )
  }

  const selectedAlerts = selectedEquipmentId
    ? allAlerts.filter((alert) => alert.equipmentId === selectedEquipmentId)
    : allAlerts
  const selectedEquipment = equipment.find((item) => item.id === selectedEquipmentId)

  return (
    <section className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 pb-4">
      <Reveal>
        <PageHeader
          eyebrow={`${ROLES_LABEL.FIELD_OPERATOR} · Operação`}
          title="Meu turno"
          meta={currentOperation?.farmName ?? (equipment[0]?.currentFarmId ? 'Fazenda atribuída · atualização automática' : 'Escolha um equipamento para começar')}
          actions={(
            <Button type="button" variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
              <Icon name="refresh" className={refreshing ? 'animate-spin text-[17px]' : 'text-[17px]'} />
              {refreshing ? 'Atualizando…' : 'Atualizar'}
            </Button>
          )}
        />
      </Reveal>

      {(error || actionError || actionMessage) && (
        <div className="flex flex-col gap-2" aria-live="polite">
          {(error || actionError) && (
            <p role="alert" className="m-0 rounded-[12px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-semibold text-danger-dark">
              {actionError ?? error}
            </p>
          )}
          {actionMessage && !actionError && (
            <p role="status" className="m-0 rounded-[12px] border border-success/25 bg-success-soft px-4 py-3 text-[14px] font-semibold text-success-dark">
              <Icon name="check_circle" className="mr-1 text-[17px]" />
              {actionMessage}
            </p>
          )}
        </div>
      )}

      {loading ? (
        <Card className="p-6">
          <div className="flex items-center gap-3 text-[15px] font-semibold text-ink-muted">
            <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent" />
            Preparando seu turno…
          </div>
        </Card>
      ) : (
        <>
          {active ? (
            <Reveal>
              <Card className="relative overflow-hidden border-brand-site/25 p-5 shadow-[0_16px_44px_rgba(223,8,42,0.10)] sm:p-6">
                <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-brand-site" />
                <div className="flex flex-col gap-5 pl-2">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Agora</p>
                      <h2 className="m-0 mt-1 text-[clamp(24px,4vw,34px)] font-extrabold leading-tight tracking-tight text-ink">{equipmentName(null, active)}</h2>
                      <p className="m-0 mt-1 text-[14px] font-semibold text-ink-muted">{active.farmName ?? 'Fazenda atribuída'} · operação {active.id.slice(0, 8)}</p>
                    </div>
                    <Chip tone={OPERATION_TONE[active.status]}>
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                      {OPERATION_LABEL[active.status]}
                    </Chip>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <Metric label={active.status === 'PAUSED' ? 'Tempo pausado' : 'Tempo ativo'} value={formatElapsed(activeElapsed)} mono />
                    <Metric label="Horímetro" value={active.latestMeterReading ? `${active.latestMeterReading.valueHours.toFixed(1)} h` : 'Sem leitura'} />
                    <Metric label="Eventos registrados" value={String(active.events?.length ?? 0)} />
                    <Metric label="Última atualização" value={formatDateTime(active.updatedAt)} compact />
                  </div>

                  {activeOperations.length > 1 && (
                    <div className="border-t border-line pt-4">
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.12em] text-ink-soft">Turnos abertos</p>
                      <div className="mt-2 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Selecionar turno aberto">
                        {activeOperations.map((operation) => (
                          <button
                            key={operation.id}
                            type="button"
                            role="tab"
                            aria-selected={operation.id === active.id}
                            className={`min-h-11 min-w-[190px] shrink-0 rounded-[11px] border px-3 py-2 text-left transition ${operation.id === active.id ? 'border-brand-site bg-brand-soft text-brand-dark' : 'border-line bg-surface text-ink-muted hover:border-line-strong'}`}
                            onClick={() => setSelectedOperationId(operation.id)}
                          >
                            <span className="block truncate text-[12px] font-extrabold">{equipmentName(null, operation)}</span>
                            <span className="mt-0.5 block text-[11px] font-semibold">{OPERATION_LABEL[operation.status]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 border-t border-line pt-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <div className="w-full sm:max-w-[210px]">
                        <FieldLabel label="Registrar horímetro (h)">
                          <Input
                            type="number"
                            inputMode="decimal"
                            step="0.1"
                            min="0"
                            value={readingInput}
                            onChange={(event) => setReadingInput(event.target.value)}
                            placeholder="Ex.: 1245,5"
                            disabled={isPending(`reading:${active.id}`)}
                          />
                        </FieldLabel>
                      </div>
                      <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={isPending(`reading:${active.id}`) || active.status !== 'ACTIVE'} onClick={() => void submitReading(active)}>
                        {isPending(`reading:${active.id}`) ? 'Salvando…' : 'Salvar leitura'}
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                      {active.status === 'ACTIVE' && (
                        <Button type="button" variant="outline" className="w-full" disabled={isPending(`pause:${active.id}`)} onClick={() => void updateOperation(active, 'pause')}>
                          <Icon name="pause" className="text-[18px]" />
                          {isPending(`pause:${active.id}`) ? 'Pausando…' : 'Pausar'}
                        </Button>
                      )}
                      {active.status === 'PAUSED' && (
                        <Button type="button" className="w-full" disabled={isPending(`resume:${active.id}`)} onClick={() => void updateOperation(active, 'resume')}>
                          <Icon name="play_arrow" className="text-[18px]" />
                          {isPending(`resume:${active.id}`) ? 'Retomando…' : 'Retomar'}
                        </Button>
                      )}
                      <Button type="button" variant="danger" className="w-full" disabled={isPending(`finish:${active.id}`)} onClick={() => void updateOperation(active, 'finish')}>
                        {isPending(`finish:${active.id}`) ? 'Finalizando…' : 'Finalizar turno'}
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            </Reveal>
          ) : pendingStart ? (
            <Reveal>
              <Card className="border-brand-site/25 bg-brand-soft p-5 sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-surface text-brand-site shadow-sm">
                    <Icon name="sync" className="text-[21px]" />
                  </span>
                  <div>
                    <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Quase pronto</p>
                    <h2 className="m-0 mt-1 text-[22px] font-extrabold tracking-tight text-ink">Confirmando {equipmentName(null, pendingStart)}</h2>
                    <p className="m-0 mt-1 text-[14px] leading-relaxed text-brand-dark">O turno foi registrado e aguarda a confirmação final do servidor.</p>
                  </div>
                </div>
              </Card>
            </Reveal>
          ) : (
            <Reveal>
              <Card className="relative overflow-hidden border-brand-site/25 bg-brand-soft p-5 sm:p-6">
                <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-brand-site" />
                <div className="flex items-start gap-3 pl-2">
                  <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-surface text-brand-site shadow-sm">
                    <Icon name="play_arrow" className="text-[22px]" />
                  </span>
                  <div>
                    <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Próxima ação</p>
                    <h2 className="m-0 mt-1 text-[23px] font-extrabold tracking-tight text-ink">Comece uma operação</h2>
                    <p className="m-0 max-w-[650px] text-[14px] leading-relaxed text-brand-dark">Escolha um equipamento abaixo. O botão ficará bloqueado durante o registro e o turno será confirmado pelo banco.</p>
                  </div>
                </div>
              </Card>
            </Reveal>
          )}

          {active && (
            <Reveal delay={0.02}>
              <LiveSignalPanel
                operation={active}
                telemetry={telemetry}
                weather={weather}
                signals={simulatedAlerts}
                enabled={demoEnabled}
                loading={telemetryLoading}
                onToggle={() => setDemoEnabled((current) => !current)}
                contextRefreshing={isPending(`context:${activeFarmId}`)}
                onRefreshContext={() => void refreshContext()}
              />
            </Reveal>
          )}

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex min-w-0 flex-col gap-5">
              <Reveal delay={0.04}>
                <section aria-labelledby="frota-heading">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Sua frota</p>
                      <h2 id="frota-heading" className="m-0 mt-1 text-[22px] font-extrabold tracking-tight text-ink">Escolha onde operar</h2>
                    </div>
                    <span className="text-[12px] font-semibold text-ink-muted">{equipment.length} {equipment.length === 1 ? 'equipamento' : 'equipamentos'}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {equipment.length === 0 ? (
                      <Card className="p-5 md:col-span-2">
                        <p className="m-0 text-[14px] font-semibold text-ink-muted">Nenhum equipamento foi atribuído ao seu turno.</p>
                      </Card>
                    ) : equipment.map((eq, index) => {
                      const operation = operationByEquipment.get(eq.id)
                      const equipmentAlerts = allAlerts.filter((alert) => alert.equipmentId === eq.id)
                      const startAction = `start:${eq.id}`
                      return (
                        <Reveal key={eq.id} delay={0.06 + index * 0.03}>
                          <Card className={`flex h-full flex-col gap-3 p-4 transition-colors sm:p-5 ${operation?.status === 'ACTIVE' ? 'border-success/35 bg-success-soft/30' : operation?.status === 'PAUSED' ? 'border-warning/35 bg-warning-soft/30' : ''}`}>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h3 className="m-0 truncate text-[16px] font-extrabold tracking-tight text-ink">{equipmentName(eq)}</h3>
                                <p className="m-0 mt-1 truncate text-[12px] font-semibold text-ink-muted">{eq.serialNumber} · {eq.fabricationYear ?? 'Ano não informado'}</p>
                              </div>
                              <Chip tone={operation ? OPERATION_TONE[operation.status] : 'neutral'}>{operation ? OPERATION_LABEL[operation.status] : 'Sem turno'}</Chip>
                            </div>

                            <div className="grid grid-cols-2 gap-2 rounded-[12px] bg-surface-subtle p-3">
                              <MiniMetric label="Contador" value={eq.totalOperatingHours != null ? `${Number(eq.totalOperatingHours).toFixed(1)} h` : '—'} />
                              <MiniMetric label="Alertas" value={equipmentAlerts.length > 0 ? String(equipmentAlerts.length) : 'Nenhum'} tone={equipmentAlerts.some((alert) => alert.severity === 'CRITICAL') ? 'danger' : equipmentAlerts.length > 0 ? 'warning' : 'normal'} />
                            </div>

                            <div className="mt-auto flex flex-col gap-2 pt-1">
                              {equipmentAlerts.length > 0 && (
                                <button type="button" className="flex min-h-10 items-center justify-between rounded-[10px] border border-line bg-surface px-3 text-left text-[13px] font-bold text-ink transition hover:border-line-strong hover:bg-surface-subtle" onClick={() => focusEquipmentAlerts(eq.id)}>
                                  <span className="flex items-center gap-2"><Icon name={equipmentAlerts.some((alert) => alert.severity === 'CRITICAL') ? 'error' : 'warning'} className={equipmentAlerts.some((alert) => alert.severity === 'CRITICAL') ? 'text-danger-dark' : 'text-warning-dark'} />Ver alertas deste equipamento</span>
                                  <Icon name="chevron_right" className="text-[18px] text-ink-soft" />
                                </button>
                              )}
                              {!operation && (
                                <Button type="button" size="lg" className="w-full" disabled={isPending(startAction)} aria-busy={isPending(startAction)} onClick={() => void beginEquipment(eq)}>
                                  <Icon name={isPending(startAction) ? 'sync' : 'play_arrow'} className={isPending(startAction) ? 'animate-spin text-[20px]' : 'text-[20px]'} />
                                  {isPending(startAction) ? 'Iniciando operação…' : 'Iniciar turno'}
                                </Button>
                              )}
                              {operation?.status === 'START_PENDING' && (
                                <Button type="button" size="lg" className="w-full" disabled={isPending(startAction)} onClick={() => void beginEquipment(eq)}>
                                  <Icon name="sync" className="text-[20px]" />
                                  {isPending(startAction) ? 'Confirmando…' : 'Confirmar início'}
                                </Button>
                              )}
                              {operation && (operation.status === 'ACTIVE' || operation.status === 'PAUSED') && (
                                <button type="button" className="flex min-h-10 items-center justify-center gap-2 rounded-full border border-line-strong px-4 text-[13px] font-bold text-ink transition hover:border-ink hover:bg-surface" onClick={() => { setSelectedOperationId(operation.id); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                                  <Icon name={operation.status === 'PAUSED' ? 'pause' : 'check_circle'} className="text-[18px] text-success-dark" />
                                  {operation.status === 'PAUSED' ? 'Operação pausada' : 'Operação ativa · ver controles'}
                                </button>
                              )}
                            </div>
                          </Card>
                        </Reveal>
                      )
                    })}
                  </div>
                </section>
              </Reveal>

              <Reveal delay={0.08}>
                <section id="alertas-operacionais" aria-labelledby="alertas-heading" className="scroll-mt-5">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-danger-dark">Sinais do campo</p>
                      <h2 id="alertas-heading" className="m-0 mt-1 text-[22px] font-extrabold tracking-tight text-ink">Alertas operacionais</h2>
                    </div>
                    <Chip tone={allAlerts.some((alert) => alert.severity === 'CRITICAL') ? 'red' : allAlerts.some((alert) => alert.severity === 'WARNING') ? 'amber' : allAlerts.length > 0 ? 'neutral' : 'green'}>
                      {allAlerts.length > 0 ? `${allAlerts.length} ${allAlerts.length === 1 ? 'sinal' : 'sinais'}` : 'Tudo normal'}
                    </Chip>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar alertas">
                    <button type="button" className={`min-h-9 rounded-full border px-3.5 text-[12px] font-bold transition ${selectedEquipmentId == null ? 'border-brand-site bg-brand-soft text-brand-dark' : 'border-line-strong text-ink-muted hover:bg-surface-subtle'}`} onClick={() => setSelectedEquipmentId(null)}>Todos os equipamentos</button>
                    {equipment.filter((eq) => allAlerts.some((alert) => alert.equipmentId === eq.id)).map((eq) => (
                      <button key={eq.id} type="button" className={`min-h-9 rounded-full border px-3.5 text-[12px] font-bold transition ${selectedEquipmentId === eq.id ? 'border-brand-site bg-brand-soft text-brand-dark' : 'border-line-strong text-ink-muted hover:bg-surface-subtle'}`} onClick={() => setSelectedEquipmentId(eq.id)}>{equipmentName(eq)}</button>
                    ))}
                  </div>

                  <Card className="mt-3 overflow-hidden p-0">
                    {selectedAlerts.length === 0 ? (
                      <div className="flex items-start gap-3 bg-success-soft px-4 py-4 sm:px-5">
                        <Icon name="check_circle" className="mt-0.5 text-[20px] text-success-dark" />
                        <div>
                          <p className="m-0 text-[14px] font-extrabold text-success-dark">Nenhum sinal pendente{selectedEquipment ? ` para ${equipmentName(selectedEquipment)}` : ''}.</p>
                          <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-success-dark/80">Quando o sistema detectar um alerta real, ele aparecerá aqui com a ação recomendada.</p>
                        </div>
                      </div>
                    ) : (
                      <ul className="m-0 list-none divide-y divide-line p-0">
                        {selectedAlerts.map((alert) => <AlertRow key={alert.id} alert={alert} simulated={alert.source === DEMO_ALERT_SOURCE} pending={isPending(`alert:${alert.status === 'OPEN' ? 'acknowledge' : 'resolve'}:${alert.id}`)} onAction={(action) => void updateAlert(alert, action)} />)}
                      </ul>
                    )}
                  </Card>
                </section>
              </Reveal>
            </div>

            <aside className="flex min-w-0 flex-col gap-5">
              {weather && (
                <Reveal delay={0.06}>
                  <Card className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Contexto</p>
                        <h2 className="m-0 mt-1 text-[18px] font-extrabold tracking-tight text-ink">Condições da fazenda</h2>
                      </div>
                      <Icon name="monitoring" className="text-[21px] text-brand-site" />
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <ContextMetric label="Clima" value={weather.weather?.tempC != null ? `${Math.round(weather.weather.tempC)} °C` : '—'} detail={weather.weather?.precipitationMm != null ? `${weather.weather.precipitationMm} mm` : 'Sem precipitação'} tone={weatherTone(weather.weather?.riskLevel)} />
                      <ContextMetric label="Hídrico" value={weather.hydric?.riverDischarge != null ? `${Math.round(weather.hydric.riverDischarge)} m³/s` : '—'} detail={weather.hydric?.floodRisk ?? 'Sem dados'} tone={weatherTone(weather.hydric?.riskLevel)} />
                    </div>
                  </Card>
                </Reveal>
              )}

              <Reveal delay={0.1}>
                <Card className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-soft">Ledger do turno</p>
                      <h2 className="m-0 mt-1 text-[18px] font-extrabold tracking-tight text-ink">Últimas leituras</h2>
                    </div>
                    <Icon name="speed" className="text-[21px] text-ink-soft" />
                  </div>
                  {readings.length === 0 ? (
                    <p className="m-0 mt-4 rounded-[11px] bg-surface-subtle px-3 py-3 text-[13px] leading-relaxed text-ink-muted">Nenhuma leitura registrada ainda.</p>
                  ) : (
                    <ul className="m-0 mt-3 list-none divide-y divide-line p-0">
                      {readings.slice(0, 5).map((reading) => (
                        <li key={reading.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="m-0 text-[14px] font-extrabold text-ink">{reading.valueHours.toFixed(1)} h</p>
                            <p className="m-0 text-[11px] font-semibold text-ink-muted">{formatDateTime(reading.capturedAt)}</p>
                          </div>
                          <Chip tone="neutral">{reading.source === 'APP_CAPTURED' ? 'Informada' : 'Sistema'}</Chip>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </Reveal>

              <Reveal delay={0.14}>
                <Card className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-soft">Rastreabilidade</p>
                      <h2 className="m-0 mt-1 text-[18px] font-extrabold tracking-tight text-ink">Histórico recente</h2>
                    </div>
                    <Icon name="history" className="text-[21px] text-ink-soft" />
                  </div>
                  {duplicateHistoryCount > 0 && (
                    <p role="status" className="m-0 mt-3 rounded-[10px] border border-warning/25 bg-warning-soft px-3 py-2.5 text-[12px] font-semibold leading-relaxed text-warning-dark">
                      {duplicateHistoryCount} registro(s) repetido(s) foram agrupados para manter a leitura confiável.
                    </p>
                  )}
                  {history.length === 0 ? (
                    <p className="m-0 mt-4 text-[13px] leading-relaxed text-ink-muted">As operações finalizadas aparecerão aqui.</p>
                  ) : (
                    <ul className="m-0 mt-3 list-none divide-y divide-line p-0">
                      {history.slice(0, 6).map(({ operation, count }) => (
                        <li key={`${operation.equipmentId}-${operation.createdAt.slice(0, 16)}`} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="m-0 truncate text-[13px] font-extrabold text-ink">{equipmentName(null, operation)}</p>
                            <p className="m-0 mt-0.5 text-[11px] font-semibold text-ink-muted">{operation.finishedAt ? formatDateTime(operation.finishedAt) : formatDateTime(operation.createdAt)}</p>
                          </div>
                          {count > 1 ? <Chip tone="amber">{count} registros</Chip> : <Chip tone={OPERATION_TONE[operation.status]}>{OPERATION_LABEL[operation.status]}</Chip>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </Reveal>
            </aside>
          </div>
        </>
      )}
    </section>
  )
}

function Metric({ label, value, mono = false, compact = false }: { label: string; value: string; mono?: boolean; compact?: boolean }) {
  return (
    <div className="min-w-0 rounded-[12px] bg-surface-subtle p-3">
      <p className="m-0 truncate text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">{label}</p>
      <p className={`m-0 mt-1 truncate font-bold text-ink ${mono ? 'font-mono text-[20px] tabular-nums' : compact ? 'text-[12px]' : 'text-[18px]'}`}>{value}</p>
    </div>
  )
}

function MiniMetric({ label, value, tone = 'normal' }: { label: string; value: string; tone?: 'normal' | 'warning' | 'danger' }) {
  return (
    <div>
      <p className="m-0 text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">{label}</p>
      <p className={`m-0 mt-0.5 text-[14px] font-extrabold ${tone === 'danger' ? 'text-danger-dark' : tone === 'warning' ? 'text-warning-dark' : 'text-ink'}`}>{value}</p>
    </div>
  )
}

function ContextMetric({ label, value, detail, tone }: { label: string; value: string; detail: string; tone: 'normal' | 'warning' | 'danger' }) {
  return (
    <div className="rounded-[11px] border border-line p-3">
      <p className="m-0 text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">{label}</p>
      <p className="m-0 mt-1 text-[18px] font-extrabold text-ink">{value}</p>
      <span className={`mt-1 inline-flex text-[11px] font-bold ${tone === 'danger' ? 'text-danger-dark' : tone === 'warning' ? 'text-warning-dark' : 'text-success-dark'}`}>{detail}</span>
    </div>
  )
}

function LiveSignalPanel({
  operation,
  telemetry,
  weather,
  signals,
  enabled,
  loading,
  contextRefreshing,
  onToggle,
  onRefreshContext,
}: {
  operation: Operation
  telemetry: SignalTelemetry | null
  weather: FieldWeatherContext | null
  signals: OperationalAlert[]
  enabled: boolean
  loading: boolean
  contextRefreshing: boolean
  onToggle: () => void
  onRefreshContext: () => void
}) {
  const latestSignal = signals[0]
  const isActive = operation.status === 'ACTIVE'
  const temperature = weather?.weather?.tempC ?? null
  const hydricRisk = weather?.hydric?.riskLevel
  const feedStatus = !enabled ? 'Demonstração pausada' : isActive ? 'Recebendo sinais' : 'Turno pausado'
  const feedTone: ChipTone = !enabled || !isActive ? 'neutral' : 'green'

  return (
    <section aria-labelledby="sinais-live-heading">
      <Card className="overflow-hidden border-line-strong">
        <div className="flex flex-col gap-4 border-b border-line bg-surface-subtle/55 px-4 py-4 sm:px-5 sm:py-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className={`relative grid size-10 shrink-0 place-items-center rounded-[12px] ${isActive && enabled ? 'bg-success-soft text-success-dark' : 'bg-surface text-ink-soft'}`}>
                {isActive && enabled && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 animate-ping rounded-full bg-success/70" />}
                {isActive && enabled && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-success" />}
                <Icon name="notifications_active" className="text-[21px]" />
              </span>
              <div className="min-w-0">
                <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand">Monitoramento ao vivo</p>
                <h2 id="sinais-live-heading" className="m-0 mt-1 text-[21px] font-extrabold tracking-tight text-ink">Sinais do equipamento</h2>
                <p className="m-0 mt-1 text-[12.5px] font-semibold text-ink-muted">{equipmentName(null, operation)} · a leitura começa junto com o turno</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <Chip tone={feedTone}>
                <span aria-hidden="true" className={`size-1.5 rounded-full ${isActive && enabled ? 'bg-success' : 'bg-ink-soft'}`} />
                {feedStatus}
              </Chip>
              <Chip tone="brand">SIMULAÇÃO</Chip>
            </div>
          </div>

          <div className="flex flex-col gap-2 text-[12px] leading-relaxed text-ink-muted sm:flex-row sm:items-center sm:justify-between">
            <p className="m-0 min-w-0">
              Fonte: <span className="font-extrabold text-ink">{telemetry?.sourceLabel ?? 'Preparando fonte'}</span>
              {telemetry ? ` · ${telemetry.statusLabel}` : ' · consultando telemetria e contexto'}
            </p>
            <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={onToggle}>
              <Icon name={enabled ? 'pause' : 'play_arrow'} className="text-[17px]" />
              {enabled ? 'Pausar demonstração' : 'Reproduzir demonstração'}
            </Button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <SignalMetric label="Pacotes recebidos" value={telemetry?.source === 'ORACLE_READ_ONLY' ? String(telemetry.eventCount) : signals.length > 0 ? String(signals.length) : '—'} detail={telemetry?.source === 'ORACLE_READ_ONLY' ? 'eventos agregados' : 'simulados em memória'} />
            <SignalMetric label="Distância" value={formatSignalValue(telemetry?.distanceKm, 'km')} detail="janela Oracle" />
            <SignalMetric label="Temperatura" value={temperature == null ? '—' : `${temperature.toFixed(1)} °C`} detail={weather?.weather ? 'snapshot atual' : 'sem snapshot'} tone={weatherTone(weather?.weather?.riskLevel)} />
            <SignalMetric label="Hídrico" value={hydricRisk ?? '—'} detail={weather?.hydric ? 'contexto atual' : 'sem snapshot'} tone={weatherTone(hydricRisk)} />
          </div>

          <div className="mt-4 rounded-[13px] border border-brand-site/20 bg-brand-soft/45 p-4" aria-live="polite">
            <div className="flex items-start gap-3">
              <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface text-brand-site">
                <Icon name={latestSignal?.type === 'CLIMATE' ? 'monitoring' : latestSignal?.type === 'HYDRIC' ? 'water_drop' : 'sync'} className="text-[18px]" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="m-0 text-[10px] font-extrabold uppercase tracking-[0.12em] text-brand-dark">Último sinal</p>
                  {latestSignal && <span className="text-[11px] font-bold text-ink-soft">{formatDateTime(latestSignal.occurredAt)}</span>}
                </div>
                <p className="m-0 mt-1 text-[14px] font-extrabold text-ink">{latestSignal?.title ?? (loading ? 'Conectando ao monitoramento…' : 'Aguardando o primeiro sinal…')}</p>
                {latestSignal?.detail && <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-ink-muted">{latestSignal.detail}</p>}
              </div>
            </div>
          </div>

          {signals.length > 1 && (
            <div className="mt-4">
              <div className="flex items-center justify-between gap-3">
                <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.12em] text-ink-soft">Chegadas recentes</p>
                <span className="text-[11px] font-semibold text-ink-soft">{signals.length} no painel</span>
              </div>
              <ul className="m-0 mt-2 list-none divide-y divide-line rounded-[11px] border border-line p-0">
                {signals.slice(1, 4).map((signal) => (
                  <li key={signal.id} className="flex items-start gap-2.5 px-3 py-2.5">
                    <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${signal.severity === 'CRITICAL' ? 'bg-danger' : signal.severity === 'WARNING' ? 'bg-warning' : 'bg-success'}`} />
                    <div className="min-w-0">
                      <p className="m-0 truncate text-[12px] font-bold text-ink">{signal.title}</p>
                      <p className="m-0 mt-0.5 text-[11px] font-semibold text-ink-soft">{formatDateTime(signal.occurredAt)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="m-0 text-[11px] leading-relaxed text-ink-soft">
              {telemetry?.message ?? 'A fonte será identificada assim que a consulta terminar.'} A simulação é local e não cria alertas no banco.
            </p>
            <Button type="button" variant="ghost" size="sm" className="w-full shrink-0 sm:w-auto" disabled={contextRefreshing} onClick={onRefreshContext}>
              <Icon name={contextRefreshing ? 'sync' : 'refresh'} className={`text-[16px] ${contextRefreshing ? 'animate-spin' : ''}`} />
              {contextRefreshing ? 'Atualizando contexto…' : 'Atualizar clima e hídrico'}
            </Button>
          </div>
        </div>
      </Card>
    </section>
  )
}

function SignalMetric({ label, value, detail, tone = 'normal' }: { label: string; value: string; detail: string; tone?: 'normal' | 'warning' | 'danger' }) {
  return (
    <div className="min-w-0 rounded-[11px] border border-line bg-surface p-3">
      <p className="m-0 truncate text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">{label}</p>
      <p className={`m-0 mt-1 truncate text-[17px] font-extrabold ${tone === 'danger' ? 'text-danger-dark' : tone === 'warning' ? 'text-warning-dark' : 'text-ink'}`}>{value}</p>
      <p className="m-0 mt-0.5 truncate text-[10.5px] font-semibold text-ink-soft">{detail}</p>
    </div>
  )
}

function formatSignalValue(value: number | null | undefined, suffix: string): string {
  return value == null ? '—' : `${value.toFixed(1)} ${suffix}`
}

function weatherTone(risk?: string): 'normal' | 'warning' | 'danger' {
  return risk === 'CRITICAL' ? 'danger' : risk === 'ATTENTION' ? 'warning' : 'normal'
}

function AlertRow({ alert, simulated, pending, onAction }: { alert: OperationalAlert; simulated: boolean; pending: boolean; onAction: (action: 'acknowledge' | 'resolve') => void }) {
  const acknowledge = alert.status === 'OPEN'
  return (
    <li className={`border-l-4 px-4 py-4 sm:px-5 ${alert.severity === 'CRITICAL' ? 'border-l-danger bg-danger-soft/40' : alert.severity === 'WARNING' ? 'border-l-warning bg-warning-soft/40' : 'border-l-line-strong'}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] font-extrabold text-ink">{alert.title}</span>
            <Chip tone={ALERT_SEVERITY_TONE[alert.severity]}>{ALERT_SEVERITY_LABEL[alert.severity]}</Chip>
            {simulated && <Chip tone="brand">Simulação</Chip>}
          </div>
          <p className="m-0 mt-1 text-[11.5px] font-bold text-ink-muted">{ALERT_TYPE_LABEL[alert.type]} · {formatDateTime(alert.occurredAt)} · {simulated ? 'Não persistido' : alert.status === 'ACKNOWLEDGED' ? 'Reconhecido' : 'Aberto'}</p>
          {alert.detail && <p className="m-0 mt-2 text-[13px] leading-relaxed text-ink">{alert.detail}</p>}
          {alert.action && <p className="m-0 mt-2 flex items-start gap-1.5 text-[12.5px] font-bold leading-relaxed text-ink-muted"><Icon name="fact_check" className="mt-0.5 shrink-0 text-[16px] text-brand-site" />{alert.action}</p>}
        </div>
        {simulated ? (
          <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-bold text-ink-soft">
            <Icon name="monitoring" className="text-[17px]" />
            Feed local
          </div>
        ) : (
          <Button type="button" variant={acknowledge ? 'outline' : 'primary'} size="sm" className="w-full shrink-0 sm:w-auto" disabled={pending} onClick={() => onAction(acknowledge ? 'acknowledge' : 'resolve')}>
            {pending ? 'Salvando…' : acknowledge ? 'Reconhecer' : 'Resolver'}
          </Button>
        )}
      </div>
    </li>
  )
}
