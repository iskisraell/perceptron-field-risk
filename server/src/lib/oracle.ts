/** Cliente Oracle lazy para integrações read-only do produto. */

import oracledb from 'oracledb'
import { config as loadEnv } from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
loadEnv({ path: path.resolve(__dirname, '../../../.env.local') })

let pool: oracledb.Pool | null = null

// ADR-0005: timestamps em UTC. A estratégia é por BIND (DB_TYPE_TIMESTAMP_TZ em
// oracle-app-store.ts `tz()`), NÃO por `oracledb.sessionTimezone` — verificado que
// essa propriedade é no-op no driver 7.x e o thin driver descarta o offset na
// leitura de TIMESTAMP WITH TIME ZONE, interpretando o wall-clock como UTC.

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Oracle não configurado: ${name} ausente`)
  return value
}

/** Não abre conexão; útil para manter o app saudável sem a integração habilitada. */
export function oracleTelemetryConfigured(): boolean {
  return Boolean(process.env.ORACLE_USER && process.env.ORACLE_PASSWORD && process.env.ORACLE_CONNECT_STRING)
}

/** Teto de cada round-trip Oracle. Fica abaixo do timeout do cliente (15s): falha rápido. */
export const ORACLE_CALL_TIMEOUT_MS = 12_000

export async function getOraclePool(): Promise<oracledb.Pool> {
  if (pool) return pool

  const created = await oracledb.createPool({
    user: required('ORACLE_USER'),
    password: required('ORACLE_PASSWORD'),
    connectString: required('ORACLE_CONNECT_STRING'),
    // Perf: poolMin 1 evita pagar cold start de conexão a cada request; poolMax 10
    // limita a concorrência no Oracle. `queueTimeout` 5s falha rápido quando o pool
    // está saturado, em vez de pendurar o request esperando slot.
    poolMin: 1,
    poolMax: 10,
    poolIncrement: 1,
    queueTimeout: 5_000,
  })

  // `callTimeout` NÃO é atributo de pool no driver 7.x (é atributo de Connection).
  // Envolvemos o getConnection do pool para aplicá-lo a TODA conexão entregue
  // (reader/store/telemetria) sem tocar nos call sites. 12s < 15s do cliente, então
  // o Oracle aborta antes e o erro sobe como erro de origem, não como request pendurada.
  const baseGetConnection = created.getConnection.bind(created) as (...args: unknown[]) => Promise<oracledb.Connection>
  ;(created as unknown as { getConnection: (...args: unknown[]) => Promise<oracledb.Connection> }).getConnection = async (
    ...args
  ) => {
    const connection = await baseGetConnection(...args)
    connection.callTimeout = ORACLE_CALL_TIMEOUT_MS
    return connection
  }

  pool = created
  return pool
}

export async function closeOraclePool(): Promise<void> {
  if (!pool) return
  await pool.close(10)
  pool = null
}
