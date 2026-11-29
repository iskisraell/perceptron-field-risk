import { describe, expect, it, vi } from 'vitest'

import type { OracleEquipmentCrosswalk } from './contracts'
import { OracleTelemetryReader, type OracleQueryConnection } from './oracle-reader'

const confirmed: OracleEquipmentCrosswalk = {
  equipmentId: 'equipment-1',
  sourceSystem: 'ORACLE_LEGACY',
  frotaId: 'fleet-42',
  contratoId: 'contract-7',
  clienteId: null,
  validFrom: null,
  validTo: null,
  confidence: 0.99,
  status: 'CONFIRMED',
  justification: 'crosswalk autorizado para a demonstração',
}

function connectionWith(rows: unknown[]): OracleQueryConnection {
  return {
    execute: vi.fn(async () => ({ rows })),
    close: vi.fn(async () => undefined),
  }
}

describe('OracleTelemetryReader', () => {
  it('agrega apenas a janela e o FROTA_ID do crosswalk confirmado', async () => {
    const connection = connectionWith([{
      PERIOD_FROM: new Date('2026-06-01T03:00:00Z'),
      PERIOD_TO: new Date('2026-06-30T03:00:00Z'),
      DISTANCE_KM: 123.4,
      DURATION_HOURS: 5.5,
      EVENT_COUNT: 17,
    }])
    const reader = new OracleTelemetryReader(async () => connection)

    const result = await reader.readAggregate({
      crosswalk: confirmed,
      from: '2026-06-01T00:00:00Z',
      to: '2026-07-01T00:00:00Z',
      limit: 1,
    })

    expect(result).toMatchObject({
      equipmentId: 'equipment-1',
      distanceKm: 123.4,
      durationMinutes: 330,
      drivingEventCount: 17,
      averageSpeedKmh: null,
      maximumSpeedKmh: null,
      provenance: {
        source: 'oracle_legacy_telemetry',
        sourceType: 'real_anonymized_external',
        replay: true,
        anonymized: true,
        mappingStatus: 'CONFIRMED',
        geographicGranularity: 'ROUTE_AGGREGATE',
      },
    })

    const execute = vi.mocked(connection.execute)
    expect(execute).toHaveBeenCalledOnce()
    const [sql, binds] = execute.mock.calls[0] ?? []
    expect(String(sql)).toContain('FROM RM570574.TB_CONTRATO_EVENTO')
    expect(String(sql)).not.toMatch(/LAT|LNG|COORD/i)
    expect(binds).toMatchObject({ frotaId: 'fleet-42', contratoId: 'contract-7' })
    expect(connection.close).toHaveBeenCalledOnce()
  })

  it('não consulta Oracle sem crosswalk confirmado', async () => {
    const factory = vi.fn(async () => connectionWith([]))
    const reader = new OracleTelemetryReader(factory)

    const result = await reader.readAggregate({
      crosswalk: { ...confirmed, status: 'PENDING' },
      from: '2026-06-01T00:00:00Z',
      to: '2026-07-01T00:00:00Z',
      limit: 1,
    })

    expect(result).toBeNull()
    expect(factory).not.toHaveBeenCalled()
  })

  it('retorna null quando a janela não tem eventos', async () => {
    const connection = connectionWith([{
      PERIOD_FROM: null,
      PERIOD_TO: null,
      DISTANCE_KM: null,
      DURATION_HOURS: null,
      EVENT_COUNT: null,
    }])
    const reader = new OracleTelemetryReader(async () => connection)

    await expect(reader.readAggregate({
      crosswalk: confirmed,
      from: '2026-06-01T00:00:00Z',
      to: '2026-07-01T00:00:00Z',
      limit: 1,
    })).resolves.toBeNull()
    expect(connection.close).toHaveBeenCalledOnce()
  })

  it('rejeita schema Oracle fora da allowlist antes de abrir conexão', async () => {
    const factory = vi.fn(async () => connectionWith([]))
    const reader = new OracleTelemetryReader(factory, { schema: 'PUBLIC' })

    await expect(reader.readAggregate({
      crosswalk: confirmed,
      from: '2026-06-01T00:00:00Z',
      to: '2026-07-01T00:00:00Z',
      limit: 1,
    })).rejects.toThrow('schema de telemetria não permitido')
    expect(factory).not.toHaveBeenCalled()
  })
})
