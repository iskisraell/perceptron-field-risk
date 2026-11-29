import { describe, expect, it } from 'vitest'

import { validateTelemetryProvenance, type TelemetryProvenance } from './contracts'

const valid: TelemetryProvenance = {
  source: 'oracle_legacy_telemetry',
  sourceType: 'real_anonymized_external',
  capturedAt: null,
  period: { from: '2025-01-01T00:00:00Z', to: '2025-01-31T23:59:59Z' },
  anonymized: true,
  replay: true,
  quality: 'GOOD',
  mappingStatus: 'CONFIRMED',
  geographicGranularity: 'ROUTE_AGGREGATE',
}

describe('telemetry provenance contract', () => {
  it('accepts an anonymized external historical source with confirmed mapping', () => {
    expect(validateTelemetryProvenance(valid)).toEqual([])
  })

  it('rejects live-looking, exact-coordinate or unconfirmed telemetry', () => {
    const errors = validateTelemetryProvenance({
      ...valid,
      replay: false,
      mappingStatus: 'PENDING',
      geographicGranularity: 'EXACT_COORDINATE',
    })

    expect(errors).toEqual(expect.arrayContaining([
      expect.stringContaining('histórica/replay'),
      expect.stringContaining('coordenada exata'),
      expect.stringContaining('crosswalk confirmado'),
    ]))
  })
})
