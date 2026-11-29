/** Smoke check read-only do schema FR_* e da fonte legada de telemetria. */

import { config as loadEnv } from 'dotenv'
import oracledb from 'oracledb'

loadEnv({ path: new URL('../../../.env.local', import.meta.url) })

const APP_TABLES = [
  'FR_USERS', 'FR_ORGANIZATIONS', 'FR_ORG_MEMBERSHIPS', 'FR_FARMS', 'FR_EQUIPMENT', 'FR_INSPECTIONS',
  'FR_INSPECTION_CHECKLIST', 'FR_EVIDENCE_ASSETS', 'FR_GEMINI_ANALYSES', 'FR_SCORE_SNAPSHOTS',
  'FR_EQUIPMENT_PROFILES', 'FR_REVIEWER_DECISIONS', 'FR_SEALS', 'FR_QR_TOKENS', 'FR_SOMPO_ASSIGNMENTS',
]

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`oracle check: variável ${name} é obrigatória`)
  return value
}

async function main(): Promise<void> {
  const pool = await oracledb.createPool({ user: required('ORACLE_USER'), password: required('ORACLE_PASSWORD'), connectString: required('ORACLE_CONNECT_STRING'), poolMin: 1, poolMax: 1, poolIncrement: 1 })
  const connection = await pool.getConnection()
  try {
    const identity = await connection.execute<{ SCHEMA_NAME: string }>("SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS SCHEMA_NAME FROM dual", [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
    console.log(`[oracle-check] schema=${identity.rows?.[0]?.SCHEMA_NAME ?? 'unknown'}`)
    for (const table of APP_TABLES) {
      const result = await connection.execute<{ CNT: number }>(`SELECT COUNT(*) AS CNT FROM ${table}`, [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
      console.log(`[oracle-check] ${table}=${Number(result.rows?.[0]?.CNT ?? 0)}`)
    }
    const constraints = await connection.execute<{ CNT: number }>("SELECT COUNT(*) AS CNT FROM USER_CONSTRAINTS WHERE TABLE_NAME LIKE 'FR_%' AND STATUS = 'ENABLED'", [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
    const triggers = await connection.execute<{ CNT: number }>("SELECT COUNT(*) AS CNT FROM USER_TRIGGERS WHERE TABLE_NAME LIKE 'FR_%' AND STATUS = 'ENABLED'", [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
    console.log(`[oracle-check] enabled_constraints=${Number(constraints.rows?.[0]?.CNT ?? 0)}`)
    console.log(`[oracle-check] enabled_triggers=${Number(triggers.rows?.[0]?.CNT ?? 0)}`)
    const integrityChecks: Array<[string, string]> = [
      ['orphan_current_profile', 'SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT e LEFT JOIN FR_EQUIPMENT_PROFILES p ON p.ID = e.CURRENT_PROFILE_ID WHERE e.CURRENT_PROFILE_ID IS NOT NULL AND p.ID IS NULL'],
      ['orphan_current_seal', 'SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT e LEFT JOIN FR_SEALS s ON s.ID = e.CURRENT_SEAL_ID WHERE e.CURRENT_SEAL_ID IS NOT NULL AND s.ID IS NULL'],
      ['orphan_superseded_inspection', 'SELECT COUNT(*) AS CNT FROM FR_INSPECTIONS i LEFT JOIN FR_INSPECTIONS target ON target.ID = i.SUPERSEDED_BY WHERE i.SUPERSEDED_BY IS NOT NULL AND target.ID IS NULL'],
      ['duplicate_seal_equipment_snapshot', 'SELECT COUNT(*) AS CNT FROM (SELECT EQUIPMENT_ID, SCORE_SNAPSHOT_ID FROM FR_SEALS GROUP BY EQUIPMENT_ID, SCORE_SNAPSHOT_ID HAVING COUNT(*) > 1)'],
      ['duplicate_active_assignment', "SELECT COUNT(*) AS CNT FROM (SELECT REVIEWER_USER_ID, FARM_ID, EQUIPMENT_ID FROM FR_SOMPO_ASSIGNMENTS WHERE STATUS = 'ACTIVE' AND (FARM_ID IS NOT NULL OR EQUIPMENT_ID IS NOT NULL) GROUP BY REVIEWER_USER_ID, FARM_ID, EQUIPMENT_ID HAVING COUNT(*) > 1)"],
      ['null_profile_model_version', 'SELECT COUNT(*) AS CNT FROM FR_EQUIPMENT_PROFILES WHERE MODEL_VERSION IS NULL'],
    ]
    for (const [label, sql] of integrityChecks) {
      const result = await connection.execute<{ CNT: number }>(sql, [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
      console.log(`[oracle-check] ${label}=${Number(result.rows?.[0]?.CNT ?? 0)}`)
    }
    const telemetry = await connection.execute<{ CNT: number; PERIOD_FROM: Date | null; PERIOD_TO: Date | null }>('SELECT COUNT(*) AS CNT, MIN(PERIODO_INICIO) AS PERIOD_FROM, MAX(PERIODO_FIM) AS PERIOD_TO FROM RM570574.TB_CONTRATO_EVENTO', [], { outFormat: oracledb.OUT_FORMAT_OBJECT })
    console.log(`[oracle-check] telemetry_rows=${Number(telemetry.rows?.[0]?.CNT ?? 0)} telemetry_period_from=${telemetry.rows?.[0]?.PERIOD_FROM?.toISOString?.() ?? 'null'} telemetry_period_to=${telemetry.rows?.[0]?.PERIOD_TO?.toISOString?.() ?? 'null'}`)
  } finally {
    await connection.close()
    await pool.close(10)
  }
}

main().catch((error) => {
  console.error('[oracle-check] falhou:', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
