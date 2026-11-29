/**
 * migrate-versions.ts — aplica as migrações Oracle versionadas (S1·c).
 *
 * Uso (autorizado para o schema compartilhado):
 *   ORACLE_USER=... ORACLE_PASSWORD=... ORACLE_CONNECT_STRING=... bun run db:oracle:versions
 *
 * Cada step é idempotente (guarda `alreadyApplied` + marcador em FR_SCHEMA_MIGRATIONS)
 * e pode ser repetido sem efeito. DDL no Oracle é auto-commit.
 */

import { config as loadEnv } from 'dotenv'
import oracledb from 'oracledb'

import { runOracleMigrations } from './migrations'

loadEnv({ path: new URL('../../../.env.local', import.meta.url) })

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Oracle não configurado: ${name} ausente`)
  return value
}

async function main(): Promise<void> {
  const pool = await oracledb.createPool({
    user: required('ORACLE_USER'),
    password: required('ORACLE_PASSWORD'),
    connectString: required('ORACLE_CONNECT_STRING'),
    poolMin: 1,
    poolMax: 2,
    poolIncrement: 1,
  })
  try {
    const result = await runOracleMigrations(pool)
    console.log(
      result.applied.length > 0
        ? `[oracle] migrations aplicadas: ${result.applied.join(', ')}`
        : '[oracle] migrations já up-to-date',
    )
  } finally {
    await pool.close(10)
  }
}

main().catch((error) => {
  console.error('[oracle] migrations falhou:', error)
  process.exitCode = 1
})
