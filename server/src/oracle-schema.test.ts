import { describe, expect, it } from 'vitest'

import { ORACLE_APP_CONSTRAINTS, ORACLE_APP_INDEXES, ORACLE_APP_PARTIAL_INDEXES, ORACLE_APP_TABLES, ORACLE_APP_TRIGGERS } from '../db/oracle/schema'

describe('Oracle app schema contract', () => {
  it('mantém as 20 tabelas do modelo Postgres no namespace FR_*', () => {
    expect(ORACLE_APP_TABLES).toHaveLength(22)
    expect(new Set(ORACLE_APP_TABLES.map((table) => table.name)).size).toBe(ORACLE_APP_TABLES.length)
    expect(ORACLE_APP_TABLES.every((table) => table.name.startsWith('FR_'))).toBe(true)
    expect(ORACLE_APP_TABLES.some((table) => table.name === 'FR_ROLE_REQUESTS')).toBe(true)
  })

  it('declara integridade semântica e índices de escopo no DDL versionado', () => {
    expect(ORACLE_APP_CONSTRAINTS.some((constraint) => constraint.name === 'FR_EQUIP_PROFILE_FK')).toBe(true)
    expect(ORACLE_APP_CONSTRAINTS.some((constraint) => constraint.name === 'FR_ASSIGN_COHERENCE_CK')).toBe(true)
    expect(ORACLE_APP_CONSTRAINTS.some((constraint) => constraint.name === 'FR_SEALS_EQUIP_SNAPSHOT_UQ')).toBe(true)
    expect(ORACLE_APP_INDEXES.some((index) => index.name === 'FR_EVIDENCE_SHA256_IX')).toBe(true)
    expect(ORACLE_APP_PARTIAL_INDEXES.some((index) => index.name === 'FR_ASSIGN_ACTIVE_UQ')).toBe(true)
    expect([...ORACLE_APP_CONSTRAINTS, ...ORACLE_APP_INDEXES, ...ORACLE_APP_PARTIAL_INDEXES, ...ORACLE_APP_TRIGGERS].every((ddl) => ddl.name.length <= 30)).toBe(true)
    expect(ORACLE_APP_TRIGGERS.some((trigger) => trigger.name === 'FR_SCORE_APPEND_TRG')).toBe(true)
  })
})
