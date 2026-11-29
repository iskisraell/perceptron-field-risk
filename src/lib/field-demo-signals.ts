import type {
  Equipment,
  EquipmentTelemetryResponse,
  OperationalAlert,
  Operation,
} from './api'

export const DEMO_ALERT_SOURCE = 'DEMO_SIMULATION'

export type FieldWeatherContext = {
  weather: {
    tempC: number | null
    precipitationMm: number | null
    windGustKmh: number | null
    riskLevel: string
    fetchedAt: string
  } | null
  hydric: {
    riverDischarge: number | null
    floodRisk: string
    riskLevel: string
    fetchedAt: string
  } | null
}

export type SignalTelemetry = {
  source: 'ORACLE_READ_ONLY' | 'FIXTURE_DEMO'
  sourceLabel: string
  statusLabel: string
  distanceKm: number | null
  durationMinutes: number | null
  eventCount: number
  maximumSpeedKmh: number | null
  counterHours: number | null
  quality: string
  period: { from: string; to: string } | null
  receivedAt: string
  message: string
}

type DemoSignalInput = {
  operation: Operation
  equipment: Equipment | null
  telemetry: SignalTelemetry
  context: FieldWeatherContext | null
  tick: number
  occurredAt: string
}

function equipmentLabel(equipment: Equipment | null, operation: Operation): string {
  if (equipment) return `${equipment.make} ${equipment.model}`
  if (operation.equipment) return `${operation.equipment.make} ${operation.equipment.model}`
  return 'Equipamento'
}

function formatNumber(value: number | null, suffix: string): string {
  return value == null ? 'sem dado' : `${value.toFixed(1)} ${suffix}`
}

function riskToSeverity(risk: string | undefined): OperationalAlert['severity'] {
  if (risk === 'CRITICAL') return 'CRITICAL'
  if (risk === 'ATTENTION' || risk === 'WARNING') return 'WARNING'
  return 'INFO'
}

export function isSimulatedAlert(alert: OperationalAlert): boolean {
  return alert.source === DEMO_ALERT_SOURCE
}

export function telemetrySnapshot(
  response: EquipmentTelemetryResponse,
  equipment: Equipment | null,
  receivedAt: string,
): SignalTelemetry {
  if (response.available) {
    return {
      source: 'ORACLE_READ_ONLY',
      sourceLabel: 'Oracle read-only',
      statusLabel: response.aggregate.provenance.replay ? 'Replay histórico' : 'Leitura agregada',
      distanceKm: response.aggregate.distanceKm,
      durationMinutes: response.aggregate.durationMinutes,
      eventCount: response.aggregate.drivingEventCount ?? 0,
      maximumSpeedKmh: response.aggregate.maximumSpeedKmh,
      counterHours: equipment?.totalOperatingHours ?? null,
      quality: response.aggregate.provenance.quality,
      period: response.aggregate.period,
      receivedAt,
      message: 'Sinal agregado recebido com proveniência da fonte Oracle.',
    }
  }

  return fixtureTelemetrySnapshot(equipment, receivedAt, response.message)
}

export function fixtureTelemetrySnapshot(
  equipment: Equipment | null,
  receivedAt: string,
  reason = 'Vínculo Oracle ainda não confirmado para este equipamento.',
): SignalTelemetry {
  return {
    source: 'FIXTURE_DEMO',
    sourceLabel: 'Fixture demonstrativo',
    statusLabel: 'Demonstração em memória',
    distanceKm: null,
    durationMinutes: null,
    eventCount: 0,
    maximumSpeedKmh: null,
    counterHours: equipment?.totalOperatingHours ?? null,
    quality: 'DEMO',
    period: null,
    receivedAt,
    message: `${reason} O feed visual usa o contador do fixture e sinais sintéticos; nada é gravado como telemetria real.`,
  }
}

export function createDemoSignal({
  operation,
  equipment,
  telemetry,
  context,
  tick,
  occurredAt,
}: DemoSignalInput): OperationalAlert {
  const name = equipmentLabel(equipment, operation)
  const sequence = Math.max(1, tick)
  const sourceDetail = telemetry.source === 'ORACLE_READ_ONLY'
    ? 'Base Oracle histórica em replay.'
    : 'Base do fixture demonstrativo; vínculo Oracle pendente.'

  if (tick === 0) {
    return {
      id: `demo-${operation.id}-${tick}`,
      farmId: operation.farmId,
      equipmentId: operation.equipmentId,
      operationId: operation.id,
      severity: 'INFO',
      type: 'SYSTEM',
      title: 'Monitoramento do turno iniciado',
      detail: `${name} está recebendo o primeiro sinal. ${sourceDetail}`,
      action: 'Nenhuma ação necessária. Os próximos sinais aparecerão automaticamente.',
      status: 'OPEN',
      occurredAt,
      replayId: `demo-replay-${operation.id}`,
      source: DEMO_ALERT_SOURCE,
      provenance: 'DEMO_SIMULATION · sem persistência',
    }
  }

  if (tick % 3 === 1) {
    const eventText = telemetry.eventCount > 0 ? `${telemetry.eventCount} eventos agregados` : 'contador de eventos aguardando vínculo'
    return {
      id: `demo-${operation.id}-${tick}`,
      farmId: operation.farmId,
      equipmentId: operation.equipmentId,
      operationId: operation.id,
      severity: 'INFO',
      type: 'TELEMETRY',
      title: `Novo pacote de telemetria recebido · #${sequence}`,
      detail: `${eventText} · distância ${formatNumber(telemetry.distanceKm, 'km')} · velocidade máxima ${formatNumber(telemetry.maximumSpeedKmh, 'km/h')}.`,
      action: 'Acompanhe a tendência; não há ação operacional indicada neste sinal.',
      status: 'OPEN',
      occurredAt,
      replayId: `demo-replay-${operation.id}`,
      source: DEMO_ALERT_SOURCE,
      provenance: 'DEMO_SIMULATION · sem persistência',
    }
  }

  if (tick % 3 === 2) {
    const temperature = context?.weather?.tempC
    const severity = temperature != null && temperature >= 35 ? 'WARNING' : 'INFO'
    return {
      id: `demo-${operation.id}-${tick}`,
      farmId: operation.farmId,
      equipmentId: operation.equipmentId,
      operationId: operation.id,
      severity,
      type: 'CLIMATE',
      title: temperature != null ? 'Temperatura atual verificada' : 'Clima aguardando snapshot',
      detail: temperature != null
        ? `${temperature.toFixed(1)} °C · precipitação ${formatNumber(context?.weather?.precipitationMm ?? null, 'mm')} · ${sourceDetail}`
        : `A API de contexto ainda não retornou temperatura para a fazenda. ${sourceDetail}`,
      action: temperature != null && temperature >= 35
        ? 'Confirme a condição no local e reduza a carga se a temperatura permanecer elevada.'
        : 'Nenhuma ação necessária; o próximo snapshot será consultado pelo painel.',
      status: 'OPEN',
      occurredAt,
      replayId: `demo-replay-${operation.id}`,
      source: DEMO_ALERT_SOURCE,
      provenance: 'DEMO_SIMULATION · sem persistência',
    }
  }

  const hydric = context?.hydric
  const hydricSeverity = riskToSeverity(hydric?.riskLevel)
  return {
    id: `demo-${operation.id}-${tick}`,
    farmId: operation.farmId,
    equipmentId: operation.equipmentId,
    operationId: operation.id,
    severity: hydricSeverity,
    type: 'HYDRIC',
    title: hydric ? 'Condição hídrica verificada' : 'Dados hídricos aguardando snapshot',
    detail: hydric
      ? `${hydric.riskLevel} · vazão ${formatNumber(hydric.riverDischarge, 'm³/s')} · risco de inundação ${hydric.floodRisk}.`
      : `A API de contexto ainda não retornou dados hídricos para a fazenda. ${sourceDetail}`,
    action: hydricSeverity === 'CRITICAL'
      ? 'Interrompa a aproximação de áreas alagadas e siga a orientação da fazenda.'
      : 'Nenhuma ação necessária; continue acompanhando o contexto antes de avançar.',
    status: 'OPEN',
    occurredAt,
    replayId: `demo-replay-${operation.id}`,
    source: DEMO_ALERT_SOURCE,
    provenance: 'DEMO_SIMULATION · sem persistência',
  }
}
