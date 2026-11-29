import oracledb from 'oracledb'
import type {
  OracleEquipmentCrosswalk,
  OracleTelemetryReadPort,
  TelemetryAggregate,
  TelemetryWindowRequest,
} from './contracts'
import { validateTelemetryProvenance } from './contracts'

export interface OracleQueryConnection {
  execute(sql: string, binds?: Record<string, unknown>, options?: Record<string, unknown>): Promise<{ rows?: unknown[] }>
  close(): Promise<void>
}

interface OracleTelemetryReaderOptions {
  schema?: string
  table?: string
}

interface AggregateRow {
  PERIOD_FROM: unknown
  PERIOD_TO: unknown
  DISTANCE_KM: unknown
  DURATION_HOURS: unknown
  EVENT_COUNT: unknown
  SPEED_ALERTS: unknown
  HARSH_EVENTS: unknown
}

const ALLOWED_TABLES = new Set(['TB_CONTRATO_EVENTO'])
const ALLOWED_SCHEMAS = new Set(['RM570574'])

function identifier(value: string, name: string): string {
  if (!/^[A-Z][A-Z0-9_$#]*$/.test(value)) throw new Error(`Oracle ${name} inválido`)
  return value
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function asIso(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function windowValue(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('janela de telemetria inválida')
  return date.toISOString()
}

function qualifiedTable(options: OracleTelemetryReaderOptions): string {
  const schema = identifier(options.schema ?? process.env.ORACLE_TELEMETRY_SCHEMA ?? 'RM570574', 'schema')
  const table = identifier(options.table ?? process.env.ORACLE_TELEMETRY_TABLE ?? 'TB_CONTRATO_EVENTO', 'tabela')
  if (!ALLOWED_SCHEMAS.has(schema)) throw new Error(`Oracle schema de telemetria não permitido: ${schema}`)
  if (!ALLOWED_TABLES.has(table)) throw new Error(`Oracle tabela de telemetria não permitida: ${table}`)
  return `${schema}.${table}`
}

function qualityFor(row: AggregateRow): TelemetryAggregate['provenance']['quality'] {
  return asNumber(row.EVENT_COUNT) && asNumber(row.EVENT_COUNT)! > 0 ? 'GOOD' : 'UNKNOWN'
}

export class OracleTelemetryReader implements OracleTelemetryReadPort {
  constructor(
    private readonly connectionFactory: () => Promise<OracleQueryConnection>,
    private readonly options: OracleTelemetryReaderOptions = {},
  ) {}

  async readAggregate(request: TelemetryWindowRequest): Promise<TelemetryAggregate | null> {
    if (request.crosswalk.status !== 'CONFIRMED') return null

    const from = windowValue(request.from)
    const to = windowValue(request.to)
    if (from >= to) throw new Error('janela de telemetria inválida: from deve ser anterior a to')
    const table = qualifiedTable(this.options)

    const connection = await this.connectionFactory()
    try {
      const result = await connection.execute(
        `SELECT
           MIN(PERIODO_INICIO) AS PERIOD_FROM,
           MAX(PERIODO_FIM) AS PERIOD_TO,
           SUM(EVENTO_DISTANCIA_KM) AS DISTANCE_KM,
           SUM(EVENTO_TEMPO_HORAS) AS DURATION_HOURS,
           SUM(QTDE_EVENTOS) AS EVENT_COUNT,
           SUM(QTDE_ALERTA_DIRECAO_ACIMA_VELOCIDADE_URBANO) + SUM(QTDE_ALERTA_DIRECAO_ACIMA_VELOCIDADE_RODOVIARIO) AS SPEED_ALERTS,
           SUM(QTDE_ALERTA_FREADA_BRUSCA_URBANO) + SUM(QTDE_ALERTA_FREADA_BRUSCA_RODOVIARIO)
             + SUM(QTDE_ALERTA_ACELERACAO_BRUSCA_URBANO) + SUM(QTDE_ALERTA_ACELERACAO_BRUSCA_RODOVIARIO) AS HARSH_EVENTS
         FROM ${table}
        WHERE FROTA_ID = :frotaId
          AND PERIODO_INICIO >= TO_TIMESTAMP_TZ(:fromValue, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
          AND PERIODO_FIM <= TO_TIMESTAMP_TZ(:toValue, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
          AND (:contratoId IS NULL OR CONTRATO_ID = :contratoId)`,
        {
          frotaId: request.crosswalk.frotaId,
          fromValue: from,
          toValue: to,
          contratoId: request.crosswalk.contratoId,
        },
        { outFormat: oracledb.OUT_FORMAT_OBJECT },
      )

      const row = result.rows?.[0] as AggregateRow | undefined
      if (!row || asNumber(row.EVENT_COUNT) === null || asNumber(row.EVENT_COUNT) === 0) return null

      const periodFrom = asIso(row.PERIOD_FROM) ?? from
      const periodTo = asIso(row.PERIOD_TO) ?? to
      const provenance = {
        source: 'oracle_legacy_telemetry' as const,
        sourceType: 'real_anonymized_external' as const,
        capturedAt: null,
        period: { from: periodFrom, to: periodTo },
        anonymized: true,
        replay: true,
        quality: qualityFor(row),
        mappingStatus: 'CONFIRMED' as const,
        geographicGranularity: 'ROUTE_AGGREGATE' as const,
      }
      const errors = validateTelemetryProvenance(provenance)
      if (errors.length > 0) throw new Error(`proveniência de telemetria inválida: ${errors.join('; ')}`)

      const durationHours = asNumber(row.DURATION_HOURS)
      return {
        equipmentId: request.crosswalk.equipmentId,
        period: { from: periodFrom, to: periodTo },
        distanceKm: asNumber(row.DISTANCE_KM),
        durationMinutes: durationHours === null ? null : durationHours * 60,
        averageSpeedKmh: null,
        maximumSpeedKmh: null,
        drivingEventCount: asNumber(row.EVENT_COUNT),
        speedAlertCount: asNumber(row.SPEED_ALERTS),
        harshEventCount: asNumber(row.HARSH_EVENTS),
        coveragePercent: null,
        provenance,
      }
    } finally {
      await connection.close()
    }
  }
}

export type { OracleEquipmentCrosswalk }
