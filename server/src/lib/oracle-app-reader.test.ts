import { describe, expect, it } from 'vitest'

import { OracleAppReader, type OracleAppConnection } from './oracle-app-reader'

function connectionFor(responses: Array<unknown[]>): { connection: OracleAppConnection; sql: string[] } {
  const sql: string[] = []
  let index = 0
  return {
    sql,
    connection: {
      async execute(statement) {
        sql.push(statement)
        return { rows: responses[index++] ?? [] }
      },
      async close() {},
    },
  }
}

function connectionForSql(responses: Array<{ matches: (statement: string) => boolean; rows: unknown[] }>): { connection: OracleAppConnection; sql: string[] } {
  const sql: string[] = []
  return {
    sql,
    connection: {
      async execute(statement) {
        sql.push(statement)
        return { rows: responses.find((response) => response.matches(statement))?.rows ?? [] }
      },
      async close() {},
    },
  }
}

describe('OracleAppReader', () => {
  it('mapeia NUMBER(1), NUMBER e paginação sem perder o escopo por farm', async () => {
    const fake = connectionFor([
      [{
        ID: 'equipment-1', ORGANIZATION_ID: 'org-1', CURRENT_FARM_ID: 'farm-1', NAME: 'Trator', TYPE: 'TRATOR', MAKE: 'Case', MODEL: 'IH',
        SERIAL_NUMBER: 'SERIAL-1', FABRICATION_YEAR: 2021, TOTAL_OPERATING_HOURS: 123.5, OPERATION_MODE_DEFAULT: 'CAMPO', STATUS: 'APPROVED_SEAL',
        CURRENT_PROFILE_ID: null, CURRENT_SEAL_ID: null, CREATED_AT: new Date('2026-01-01T00:00:00Z'), UPDATED_AT: new Date('2026-01-01T00:00:00Z'), MY_INSPECTION_COUNT: 2,
      }],
      [{ EQUIPMENT_ID: 'equipment-1', EVIDENCE_ID: 'evidence-lateral-1' }],
      [{ CNT: 1 }],
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const result = await reader.listEquipment({ farmIds: ['farm-1'], page: 1, pageSize: 20, userId: 'user-1' })

    expect(result.total).toBe(1)
    expect(result.rows[0].equipment.currentFarmId).toBe('farm-1')
    expect(result.rows[0].equipment.status).toBe('APPROVED_SEAL')
    expect(result.rows[0].myInspectionCount).toBe(2)
    expect(result.rows[0].latestLateralEvidenceId).toBe('evidence-lateral-1')
    expect(fake.sql[0]).toContain('CURRENT_FARM_ID IN (:farm0)')
    expect(fake.sql[0]).toContain('FETCH NEXT :pageSize ROWS ONLY')
    // Capa LATERAL_VIEW em UMA query por página (window function), sem N+1.
    expect(fake.sql[1]).toContain('ROW_NUMBER() OVER (PARTITION BY i.EQUIPMENT_ID')
    expect(fake.sql[1]).toContain("ea.SLOT = 'LATERAL_VIEW'")
  })

  it('carrega detalhe completo e converte JSON CLOB/booleano para o contrato REST', async () => {
    const fake = connectionFor([
      [{
        ID: 'inspection-1', EQUIPMENT_ID: 'equipment-1', FARM_ID: 'farm-1', OPERATOR_ID: 'user-1', CLIENT_REQUEST_ID: 'request-1', OPERATION_MODE: 'CAMPO', STATUS: 'PENDING_REVIEW',
        GPS_LAT: '-23.5', GPS_LNG: '-46.6', GPS_ACCURACY_M: '4.2', SIDECAR_JSON: '{"userId":"clerk-user"}', CONTEXT_JSON: null,
        OCCURRED_AT: new Date('2026-01-01T00:00:00Z'), STARTED_AT: new Date('2026-01-01T00:00:00Z'), SUBMITTED_AT: new Date('2026-01-01T00:01:00Z'),
        PROCESSED_AT: null, COMPLETED_AT: null, FAILURE_REASON: null, SUPERSEDED_BY: null, CREATED_AT: new Date('2026-01-01T00:00:00Z'), UPDATED_AT: new Date('2026-01-01T00:01:00Z'),
      }],
      [{ ID: 'evidence-1', INSPECTION_ID: 'inspection-1', UPLOAD_ID: 'upload-1', SLOT: 'FRONT_VIEW', CONTENT_TYPE: 'image/jpeg', SIZE_BYTES: '12', SHA256: 'a'.repeat(64), PHASH: 'p', EXIF_DECLARED: '{"userId":"clerk-user"}', DECLARED_QUALITY: 'GOOD', STATUS: 'DONE', ANALYSIS_ATTEMPTS: 1, ANALYZED_AT: new Date('2026-01-01T00:02:00Z'), CREATED_AT: new Date('2026-01-01T00:01:00Z') }],
      [{ ITEM_CODE: 'NO_VISIBLE_LEAK', PASSED: 0 }],
      [{ ID: 'snapshot-1', INSPECTION_ID: 'inspection-1', GEMINI_ANALYSIS_ID: 'gemini-1', RISK_SCORE: 80, CLASSIFICATION: 'ALTO', AXIS_FACTORS: '{}', DIVERGENCE: '[]', EVIDENCE_FLAGS: '[]', RECOMMENDATION: 'Revisar', AI_CONFIDENCE: 0.9, NEEDS_HUMAN_REVIEW: 1, GUARDIAN_VERDICTS: '[]', GUARDIAN_REVIEW_REQUIRED: 0, CRITICAL_FAILURES_COUNT: 1, EVIDENCE_CONFIDENCE: 1, ROW_HASH: 'hash', PREV_HASH: null, PROMPT_HASH: null, PROMPT_VERSION: 'v1', SCHEMA_VERSION: 'v1', RUBRIC_VERSION: '1.0.0', GENERATION_CONFIG: null, PHOTO_HASHES: null, CONFIG_HASH: null, CREATED_AT: new Date('2026-01-01T00:03:00Z') }],
      [{ ID: 'gemini-1', INSPECTION_ID: 'inspection-1', ATTEMPT: 1, MODEL: 'mock', MODEL_VERSION: null, FINISH_REASON: 'OK', RISK_SCORE: 80, CLASSIFICATION: 'ALTO', AI_CONFIDENCE: 0.9, NEEDS_HUMAN_REVIEW: 1, RECOMMENDATION: 'Revisar', AXIS_FACTORS: '{}', DIVERGENCE: '[]', EVIDENCE_FLAGS: '[]', PHOTO_QUALITY: null, RAW_RESPONSE: '{}', PROMPT_HASH: null, PROMPT_VERSION: 'v1', SCHEMA_VERSION: 'v1', RUBRIC_VERSION: '1.0.0', GENERATION_CONFIG: null, PHOTO_HASHES: null, CREATED_AT: new Date('2026-01-01T00:03:00Z') }],
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const result = await reader.getInspectionFull('inspection-1')

    expect(result?.inspection.gpsLat).toBe(-23.5)
    expect(result?.inspection.sidecarJson).toEqual({ userId: 'clerk-user' })
    expect(result?.evidence[0].exifDeclared).toEqual({ userId: 'clerk-user' })
    expect(result?.scoreSnapshot?.needsHumanReview).toBe(true)
    expect(result?.geminiAnalysis?.riskScore).toBe(80)
    expect(fake.sql).toHaveLength(5)
  })

  it('mantém o filtro de fazenda nas listas rurais e nos selos Oracle', async () => {
    const fake = connectionFor([
      [], [{ CNT: 0 }],
      [], [{ CNT: 0 }],
      [],
      [],
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    await reader.listAlerts({ farmIds: ['farm-1', 'farm-2'], farmId: 'farm-2', page: 1, pageSize: 8 })
    await reader.listOperations({ farmIds: ['farm-1', 'farm-2'], farmId: 'farm-2', page: 1, pageSize: 8 })
    await reader.listActiveSeals(['farm-1', 'farm-2'], 'farm-2')
    await reader.listExpiringSeals(['farm-1', 'farm-2'], new Date('2026-12-31T00:00:00Z'), 'farm-2')

    expect(fake.sql[0]).toContain('a.FARM_ID IN (:farm0, :farm1)')
    expect(fake.sql[0]).toContain('a.FARM_ID = :farmId')
    expect(fake.sql[2]).toContain('o.FARM_ID IN (:farm0, :farm1)')
    expect(fake.sql[2]).toContain('o.FARM_ID = :farmId')
    expect(fake.sql[4]).toContain('e.CURRENT_FARM_ID = :farmId')
    expect(fake.sql[5]).toContain('e.CURRENT_FARM_ID = :farmId')
  })

  it('aplica filtros de analytics no SQL e não conta linhas quando só precisa dos resultados', async () => {
    const occurredAt = new Date('2026-01-01T00:00:00Z')
    const fake = connectionForSql([
      {
        matches: (statement) => statement.includes('FROM FR_INSPECTIONS') && statement.includes('FETCH NEXT'),
        rows: [{
          ID: 'inspection-1', EQUIPMENT_ID: 'equipment-1', FARM_ID: 'farm-1', OPERATOR_ID: 'operator-1', CLIENT_REQUEST_ID: 'client-1',
          OPERATION_MODE: 'CAMPO', STATUS: 'COMPLETED', GPS_LAT: null, GPS_LNG: null, GPS_ACCURACY_M: null, SIDECAR_JSON: null, CONTEXT_JSON: null,
          OCCURRED_AT: occurredAt, STARTED_AT: occurredAt, SUBMITTED_AT: occurredAt, PROCESSED_AT: occurredAt, COMPLETED_AT: occurredAt,
          FAILURE_REASON: null, SUPERSEDED_BY: null, CREATED_AT: occurredAt, UPDATED_AT: occurredAt,
        }],
      },
      {
        matches: (statement) => statement.includes('FROM FR_SCORE_SNAPSHOTS'),
        rows: [{
          ID: 'snapshot-1', INSPECTION_ID: 'inspection-1', GEMINI_ANALYSIS_ID: 'gemini-1', RISK_SCORE: 62, CLASSIFICATION: 'MODERADO', AXIS_FACTORS: '{}',
          DIVERGENCE: '[]', EVIDENCE_FLAGS: '[]', RECOMMENDATION: 'Revisar', AI_CONFIDENCE: 0.9, NEEDS_HUMAN_REVIEW: 1, GUARDIAN_VERDICTS: '[]',
          GUARDIAN_REVIEW_REQUIRED: 0, CRITICAL_FAILURES_COUNT: 0, EVIDENCE_CONFIDENCE: 1, ROW_HASH: 'hash', PREV_HASH: null, PROMPT_HASH: null,
          PROMPT_VERSION: 'v1', SCHEMA_VERSION: 'v1', RUBRIC_VERSION: '1.0.0', GENERATION_CONFIG: null, PHOTO_HASHES: null, CONFIG_HASH: null, CREATED_AT: occurredAt,
        }],
      },
      {
        matches: (statement) => statement.includes('FROM FR_EQUIPMENT WHERE ID IN'),
        rows: [{
          ID: 'equipment-1', ORGANIZATION_ID: 'org-1', CURRENT_FARM_ID: 'farm-1', NAME: 'Trator', TYPE: 'TRATOR', MAKE: 'Case', MODEL: 'IH',
          SERIAL_NUMBER: 'SERIAL-1', FABRICATION_YEAR: 2021, TOTAL_OPERATING_HOURS: 123.5, OPERATION_MODE_DEFAULT: 'CAMPO', STATUS: 'APPROVED_SEAL',
          CURRENT_PROFILE_ID: null, CURRENT_SEAL_ID: null, CREATED_AT: occurredAt, UPDATED_AT: occurredAt,
        }],
      },
      {
        matches: (statement) => statement.includes('FROM FR_FARMS WHERE ID IN'),
        rows: [{
          ID: 'farm-1', ORGANIZATION_ID: 'org-1', NAME: 'Fazenda Demo', CITY: null, UF: 'MG', REGION: null, CEP: null, LAT: -19.9, LNG: -44.0,
          CROP_TYPE: 'MILHO', ACTIVE: 1, CREATED_AT: occurredAt,
        }],
      },
      { matches: (statement) => statement.includes('FROM FR_SEALS WHERE STATUS'), rows: [] },
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const result = await reader.listScoredInspections({
      farmIds: ['farm-1'],
      farmId: 'farm-1',
      equipmentId: 'equipment-1',
      operationMode: 'CAMPO',
      from: new Date('2025-12-01T00:00:00Z'),
      to: new Date('2026-02-01T00:00:00Z'),
    })

    expect(result).toHaveLength(1)
    expect(result[0].inspection.id).toBe('inspection-1')
    const pageWithoutTotal = await reader.listInspections({ farmIds: ['farm-1'], page: 1, pageSize: 1, includeTotal: false })
    expect(pageWithoutTotal.total).toBeUndefined()
    const inspectionSql = fake.sql.find((statement) => statement.includes('FROM FR_INSPECTIONS') && statement.includes('FETCH NEXT'))
    expect(inspectionSql).toContain('FARM_ID = :farmId')
    expect(inspectionSql).toContain('EQUIPMENT_ID = :equipmentId')
    expect(inspectionSql).toContain('OPERATION_MODE = :operationMode')
    expect(fake.sql.some((statement) => statement.includes('COUNT(*) AS CNT FROM FR_INSPECTIONS'))).toBe(false)
  })

  it('lista versões de cerca ACTIVE por fazenda em UMA query (maior versão vence)', async () => {
    const fake = connectionFor([
      [
        { FARM_ID: 'farm-1', VERSION: 2 },
        { FARM_ID: 'farm-1', VERSION: 4 },
        { FARM_ID: 'farm-2', VERSION: 1 },
      ],
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const versions = await reader.listActiveGeofenceVersions(['farm-1', 'farm-2', 'farm-3'])

    expect(fake.sql).toHaveLength(1)
    expect(fake.sql[0]).toContain('ACTIVE = 1')
    expect(fake.sql[0]).toContain('FARM_ID IN (:farm0, :farm1, :farm2)')
    expect(versions.get('farm-1')).toBe(4)
    expect(versions.get('farm-2')).toBe(1)
    expect(versions.has('farm-3')).toBe(false)
  })

  it('lista equipamentos/selos/fazendas por ids em batch (IN, sem loop)', async () => {
    const fake = connectionForSql([
      { matches: (statement) => statement.includes('FROM FR_EQUIPMENT WHERE ID IN'), rows: [{ ID: 'e-1', ORGANIZATION_ID: 'o-1', CURRENT_FARM_ID: 'f-1', NAME: 'Trator', TYPE: 'TRATOR', MAKE: 'Case', MODEL: 'IH', SERIAL_NUMBER: 'S-1', FABRICATION_YEAR: 2021, TOTAL_OPERATING_HOURS: null, OPERATION_MODE_DEFAULT: 'CAMPO', STATUS: 'APPROVED_SEAL', CURRENT_PROFILE_ID: null, CURRENT_SEAL_ID: null, CREATED_AT: new Date('2026-01-01T00:00:00Z'), UPDATED_AT: new Date('2026-01-01T00:00:00Z') }] },
      { matches: (statement) => statement.includes('FROM FR_SEALS WHERE ID IN'), rows: [{ ID: 'seal-1', EQUIPMENT_ID: 'e-1', INSPECTION_ID: 'i-1', SCORE_SNAPSHOT_ID: 's-1', EQUIPMENT_PROFILE_ID: null, REVIEWER_DECISION_ID: null, STATUS: 'ACTIVE', EMITTED_AT: null, VALID_UNTIL: null, ISSUED_BY: 'system', OVERRIDE_BY_HUMAN: 0, OVERRIDE_REASON: null, REVOCATION_REASON: null, REVOKED_AT: null, REVOKED_BY: null, TOKEN_HASH: 't', SEAL_HASH: 'h', PREV_SEAL_HASH: null, SEAL_SIGNATURE: null, CREATED_AT: new Date('2026-01-01T00:00:00Z') }] },
      { matches: (statement) => statement.includes('FROM FR_INSPECTIONS WHERE ID IN'), rows: [{ ID: 'i-1', FARM_ID: 'f-1' }, { ID: 'i-2', FARM_ID: null }] },
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const equipment = await reader.listEquipmentByIds(['e-1'])
    const seals = await reader.listSealsByIds(['seal-1'])
    const farms = await reader.getInspectionFarmIds(['i-1', 'i-2'])

    expect(equipment[0].id).toBe('e-1')
    expect(seals[0].status).toBe('ACTIVE')
    expect(farms.get('i-1')).toBe('f-1')
    expect(farms.has('i-2')).toBe(false)
    expect(fake.sql[0]).toContain('ID IN (:id0)')
    expect(fake.sql[1]).toContain('ID IN (:id0)')
    expect(fake.sql[2]).toContain('ID IN (:inspection0, :inspection1)')
  })
})

