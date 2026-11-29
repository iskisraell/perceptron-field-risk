/**
 * oracle-transaction.ts — wrapper de transação Oracle para o app (ADR-0005 / S1).
 *
 * O Postgres usava `db.transaction(...)` do Drizzle. No Oracle First o wrapper
 * abaixo abre uma conexão, inicia a transação, executa `work(tx)` com
 * `autoCommit: false` e confirma tudo ou desfaz tudo. `tx.execute` mantém a mesma
 * forma do reader (`OracleAppConnection`), somando `rowsAffected` para os writers.
 *
 * Semântica: em `node-oracledb` a primeira execução com `autoCommit: false` inicia
 * a transação; `commit()`/`rollback()` encerram. `beginTransaction()` (oracledb 6+)
 * é chamado quando disponível para tornar o início explícito.
 */

import { getOraclePool } from './oracle'
import oracledb from 'oracledb'
import type { OracleAppConnection } from './oracle-app-reader'

/** Conexão de escrita — soma commit/rollback ao contrato do reader. */
export interface OracleWriteConnection extends OracleAppConnection {
  commit(): Promise<void>
  rollback(): Promise<void>
}

export type OracleWriteConnectionFactory = () => Promise<OracleWriteConnection>

/** Transação exposta ao `work` — `execute` sempre roda dentro da transação corrente. */
export interface OracleTx {
  execute(
    sql: string,
    binds?: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<{ rows?: unknown[]; rowsAffected?: number }>
  commit(): Promise<void>
  rollback(): Promise<void>
  close(): Promise<void>
}

/** Abre uma conexão do pool do app Oracle (default) — usada por rotas/testes. */
export async function getOracleAppConnection(): Promise<OracleWriteConnection> {
  return (await getOraclePool()).getConnection() as unknown as OracleWriteConnection
}

/**
 * Executa `work` dentro de uma transação Oracle única.
 *
 * - abre conexão (factory injetável para testes);
 * - passa `tx.execute` com `autoCommit: false`;
 * - confirma no sucesso; desfaz em qualquer erro; fecha sempre.
 */
export async function withOracleTransaction<T>(
  factory: OracleWriteConnectionFactory,
  work: (tx: OracleTx) => Promise<T>,
): Promise<T> {
  const connection = await factory()
  const tx: OracleTx = {
    async execute(sql, binds, options) {
      // `OUT_FORMAT_OBJECT` é obrigatório para os SELECTs do store: os leitores
      // usam `cell(row, 'COLUNA')`, que só funciona com linhas-objeto (o default
      // do driver é array, o que devolvia `undefined` silenciosamente).
      return connection.execute(sql, binds, {
        autoCommit: false,
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        ...(options ?? {}),
      })
    },
    async commit() {
      return connection.commit()
    },
    async rollback() {
      return connection.rollback()
    },
    async close() {
      return connection.close()
    },
  }

  try {
    const begin = (connection as unknown as { beginTransaction?: () => Promise<void> }).beginTransaction
    if (typeof begin === 'function') await begin.call(connection)
    const result = await work(tx)
    await tx.commit()
    return result
  } catch (err) {
    try {
      await tx.rollback()
    } catch {
      // rollback best-effort: se a conexão já caiu, o erro original propaga.
    }
    throw err
  } finally {
    try {
      await tx.close()
    } catch {
      // close best-effort no cleanup.
    }
  }
}
