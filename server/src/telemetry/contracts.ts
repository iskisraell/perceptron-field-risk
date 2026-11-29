export const TELEMETRY_SOURCE_TYPES = [
  'synthetic',
  'real_anonymized_external',
  'app_captured',
  'derived',
] as const

export type TelemetrySourceType = (typeof TELEMETRY_SOURCE_TYPES)[number]
export type TelemetryMappingStatus = 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CONFLICT'
export type TelemetryQuality = 'GOOD' | 'DEGRADED' | 'UNKNOWN'

export interface TelemetryProvenance {
  source: 'oracle_legacy_telemetry'
  sourceType: TelemetrySourceType
  capturedAt: string | null
  period: { from: string; to: string }
  anonymized: boolean
  replay: boolean
  quality: TelemetryQuality
  mappingStatus: TelemetryMappingStatus
  geographicGranularity: 'ROUTE_AGGREGATE' | 'MUNICIPALITY' | 'STATE' | 'EXACT_COORDINATE'
}

export interface OracleEquipmentCrosswalk {
  equipmentId: string
  sourceSystem: 'ORACLE_LEGACY'
  frotaId: string
  contratoId: string | null
  clienteId: string | null
  validFrom: string | null
  validTo: string | null
  confidence: number
  status: TelemetryMappingStatus
  justification: string
}

export interface TelemetryWindowRequest {
  crosswalk: OracleEquipmentCrosswalk
  from: string
  to: string
  limit: number
}

export interface TelemetryAggregate {
  equipmentId: string
  period: { from: string; to: string }
  distanceKm: number | null
  durationMinutes: number | null
  averageSpeedKmh: number | null
  maximumSpeedKmh: number | null
  drivingEventCount: number | null
  /** Alertas de direção acima da velocidade da via (urbano + rodoviário), somados no período. */
  speedAlertCount: number | null
  /** Freadas e acelerações bruscas (urbano + rodoviário), somadas no período. */
  harshEventCount: number | null
  coveragePercent: number | null
  provenance: TelemetryProvenance
}

export type TelemetryAvailability = 'AVAILABLE' | 'MAPPING_PENDING' | 'SOURCE_UNAVAILABLE' | 'NO_DATA'

export interface TelemetryUnavailable {
  available: false
  status: Exclude<TelemetryAvailability, 'AVAILABLE'>
  message: string
  provenance: Pick<TelemetryProvenance, 'source' | 'mappingStatus' | 'geographicGranularity'>
}

/** Read-only boundary: no write method exists by design. */
export interface OracleTelemetryReadPort {
  readAggregate(request: TelemetryWindowRequest): Promise<TelemetryAggregate | null>
}

export function validateTelemetryProvenance(provenance: TelemetryProvenance): string[] {
  const errors: string[] = []
  if (provenance.sourceType === 'real_anonymized_external' && !provenance.anonymized) {
    errors.push('telemetria externa real precisa estar marcada como anonimizada')
  }
  if (provenance.sourceType === 'real_anonymized_external' && !provenance.replay) {
    errors.push('telemetria externa da demo precisa estar marcada como histórica/replay')
  }
  if (provenance.geographicGranularity === 'EXACT_COORDINATE') {
    errors.push('coordenada exata não é permitida no contexto de produto')
  }
  if (provenance.period.from >= provenance.period.to) {
    errors.push('período da telemetria precisa ter início anterior ao fim')
  }
  if (provenance.mappingStatus !== 'CONFIRMED') {
    errors.push('telemetria sem crosswalk confirmado não pode ser exibida como contexto')
  }
  return errors
}
