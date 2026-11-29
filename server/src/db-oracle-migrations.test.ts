import { describe, expect, it } from 'vitest'
import oracledb from 'oracledb'

import { runOracleMigrations } from '../db/oracle/migrations'

/** Pool fake: responde por conteúdo do SQL (sem abrir conexão Oracle real). */
function fakePool(config: { versions?: string[]; constraintCondition?: string | null; missingTables?: string[]; missingColumns?: string[]; cnpjNullable?: boolean; emailNullable?: boolean }) {
  const executes: string[] = []
  const connection = {
    async execute(sql: string, _binds?: unknown, _options?: unknown) {
      executes.push(sql)
      if (sql.startsWith('SELECT VERSION FROM FR_SCHEMA_MIGRATIONS')) {
        return { rows: (config.versions ?? []).map((version) => ({ VERSION: version })) }
      }
      if (sql.includes('SEARCH_CONDITION')) {
        return { rows: config.constraintCondition == null ? [] : [{ SEARCH_CONDITION: config.constraintCondition }] }
      }
      if (sql.includes('FROM USER_TABLES')) {
        const match = sql.match(/TABLE_NAME = '([^']+)'/)
        const table = match ? match[1] : ''
        return { rows: [{ CNT: (config.missingTables ?? []).includes(table) ? 0 : 1 }] }
      }
      // v9/v11 leem NULLABLE (nullable !== 'Y' ⇒ ainda NOT NULL, precisa aplicar).
      if (sql.includes('NULLABLE')) {
        const column = sql.match(/COLUMN_NAME = '([^']+)'/)?.[1] ?? ''
        if (column === 'EMAIL') {
          return { rows: [{ NULLABLE: config.emailNullable === false ? 'N' : 'Y' }] }
        }
        return { rows: [{ NULLABLE: config.cnpjNullable === false ? 'N' : 'Y' }] }
      }
      if (sql.includes('FROM USER_TAB_COLUMNS')) {
        const match = sql.match(/COLUMN_NAME = '([^']+)'/)
        const column = match ? match[1] : ''
        return { rows: [{ CNT: (config.missingColumns ?? []).includes(column) ? 0 : 1 }] }
      }
      return { rows: [], rowsAffected: 0 }
    },
    async close() {},
  }
  const pool = { async getConnection() { return connection } } as unknown as oracledb.Pool
  return { pool, executes }
}

const V3 = '2026-08-27-fr-app-v3'
const V4 = '2026-08-27-fr-app-v4'
const V5 = '2026-08-27-fr-app-v5'
const V9 = '2026-09-15-fr-app-v9'
const V10 = '2026-09-15-fr-app-v10'
const V11 = '2026-09-15-fr-app-v11'
const V12 = '2026-09-15-fr-app-v12'

describe('runOracleMigrations', () => {
  it('aplica a v3 quando a constraint FR_USERS_ROLE_CK ainda é a antiga (sem FIELD_OPERATOR)', async () => {
    const { pool, executes } = fakePool({
      versions: [],
      constraintCondition: "ROLE IN ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO')",
    })

    const result = await runOracleMigrations(pool)

    // v3 aplicada (SQL rodou); steps posteriores já no estado-alvo (não entram em applied).
    expect(result.applied).toEqual([V3])
    expect(result.alreadyUpToDate).toBe(false)
    expect(executes.some((sql) => sql.includes('ALTER TABLE FR_USERS DROP CONSTRAINT FR_USERS_ROLE_CK'))).toBe(true)
    expect(executes.some((sql) => sql.includes("ADD CONSTRAINT FR_USERS_ROLE_CK CHECK (ROLE IN ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO','FIELD_OPERATOR'))"))).toBe(true)
    expect(executes.some((sql) => sql.includes('MERGE INTO FR_SCHEMA_MIGRATIONS'))).toBe(true)
  })

  it('não re-executa uma versão já registrada em FR_SCHEMA_MIGRATIONS', async () => {
    const { pool, executes } = fakePool({ versions: [V3], constraintCondition: null })

    const result = await runOracleMigrations(pool)

    // v3 já registrada (skip); steps posteriores no estado-alvo → nada a aplicar.
    expect(result.applied).toEqual([])
    expect(result.alreadyUpToDate).toBe(true)
    expect(executes.some((sql) => sql.includes('DROP CONSTRAINT FR_USERS_ROLE_CK'))).toBe(false)
  })

  it('aplica a v4 criando as tabelas de operação quando FR_OPERATIONS não existe', async () => {
    const { pool, executes } = fakePool({
      versions: [V3],
      constraintCondition: "ROLE IN ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO','FIELD_OPERATOR')",
      missingTables: ['FR_OPERATIONS'],
    })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([V4])
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_OPERATIONS'))).toBe(true)
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_OPERATION_EVENTS'))).toBe(true)
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_METER_READINGS'))).toBe(true)
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_FIELD_ASSIGNMENTS'))).toBe(true)
    expect(executes.some((sql) => sql.includes('CREATE INDEX FR_OPS_EQUIP_IX'))).toBe(true)
  })

  it('marca a v3 sem executar quando a constraint já aceita FIELD_OPERATOR (idempotente no estado-alvo)', async () => {
    const { pool, executes } = fakePool({
      versions: [],
      constraintCondition: "ROLE IN ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO','FIELD_OPERATOR')",
    })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([])
    expect(executes.some((sql) => sql.includes('DROP CONSTRAINT FR_USERS_ROLE_CK'))).toBe(false)
    expect(executes.some((sql) => sql.includes('MERGE INTO FR_SCHEMA_MIGRATIONS'))).toBe(true)
  })

  it('aplica a v9 tornando o CNPJ nullable quando a coluna ainda é NOT NULL', async () => {
    const { pool, executes } = fakePool({ versions: [V3], cnpjNullable: false })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([V9])
    // A guarda consulta a coluna certa (FR_ORGANIZATIONS.CNPJ em USER_TAB_COLUMNS).
    expect(executes.some((sql) => sql.includes("TABLE_NAME = 'FR_ORGANIZATIONS'") && sql.includes("COLUMN_NAME = 'CNPJ'"))).toBe(true)
    expect(executes.some((sql) => sql.includes('ALTER TABLE FR_ORGANIZATIONS MODIFY (CNPJ VARCHAR2(40) NULL)'))).toBe(true)
  })

  it('aplica a v10 criando FR_ROLE_REQUESTS e os índices quando a tabela não existe', async () => {
    const { pool, executes } = fakePool({ versions: [V3, V9], missingTables: ['FR_ROLE_REQUESTS'] })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([V10])
    expect(executes.some((sql) => sql.includes("TABLE_NAME = 'FR_ROLE_REQUESTS'"))).toBe(true)
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_ROLE_REQUESTS'))).toBe(true)
    expect(executes.some((sql) => sql.includes('FR_ROLE_REQ_STATUS_IX'))).toBe(true)
    expect(executes.some((sql) => sql.includes('FR_ROLE_REQ_USER_IX'))).toBe(true)
    expect(executes.some((sql) => sql.includes('FR_ROLE_REQ_PENDING_UQ'))).toBe(true)
  })

  it('aplica a v11 tornando o EMAIL nullable quando a coluna ainda é NOT NULL', async () => {
    const { pool, executes } = fakePool({ versions: [V3, V9, V10], emailNullable: false })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([V11])
    expect(executes.some((sql) => sql.includes("TABLE_NAME = 'FR_USERS'") && sql.includes("COLUMN_NAME = 'EMAIL'"))).toBe(true)
    expect(executes.some((sql) => sql.includes('ALTER TABLE FR_USERS MODIFY (EMAIL VARCHAR2(320) NULL)'))).toBe(true)
  })

  it('marca v9/v10/v11 como já no estado-alvo sem re-executar (idempotente)', async () => {
    const { pool, executes } = fakePool({ versions: [] })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([])
    expect(result.alreadyUpToDate).toBe(true)
    expect(executes.some((sql) => sql.includes('MODIFY (CNPJ'))).toBe(false)
    expect(executes.some((sql) => sql.includes('CREATE TABLE FR_ROLE_REQUESTS'))).toBe(false)
    expect(executes.some((sql) => sql.includes('MODIFY (EMAIL'))).toBe(false)
    expect(executes.some((sql) => sql.includes('ADD (ANALYSIS_FAILURE'))).toBe(false)
  })

  it('aplica a v12 adicionando ANALYSIS_FAILURE quando a coluna não existe (fila S-C)', async () => {
    const { pool, executes } = fakePool({ versions: [V3, V9, V10, V11], missingColumns: ['ANALYSIS_FAILURE'] })

    const result = await runOracleMigrations(pool)

    expect(result.applied).toEqual([V12])
    expect(executes.some((sql) => sql.includes("TABLE_NAME = 'FR_EVIDENCE_ASSETS'") && sql.includes("COLUMN_NAME = 'ANALYSIS_FAILURE'"))).toBe(true)
    expect(executes.some((sql) => sql.includes('ALTER TABLE FR_EVIDENCE_ASSETS ADD (ANALYSIS_FAILURE VARCHAR2(500))'))).toBe(true)
  })
})
