/**
 * oracle-transaction.test.ts — regressão do wrapper de transação Oracle.
 *
 * O store lê linhas com `cell(row, 'COLUNA')`; isso exige `OUT_FORMAT_OBJECT`.
 * Sem o default no wrapper, o driver devolvia arrays e os SELECTs do store
 * silenciosamente viravam `undefined` (versão de geofence, revogação de selo,
 * monotonicidade de horímetro, dedupe de alerta e o lock do bootstrap).
 */
import { describe, expect, it, vi } from 'vitest'
import oracledb from 'oracledb'

import { withOracleTransaction, type OracleWriteConnection } from './oracle-transaction'

function fakeConnection() {
  const execute = vi.fn().mockResolvedValue({ rows: [], rowsAffected: 0 })
  const connection = {
    execute,
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  }
  return { connection, execute }
}

describe('withOracleTransaction', () => {
  it('executa SELECT com OUT_FORMAT_OBJECT (linhas-objeto para os leitores do store)', async () => {
    const { connection, execute } = fakeConnection()

    const result = await withOracleTransaction(
      async () => connection as unknown as OracleWriteConnection,
      async (tx) => {
        await tx.execute('SELECT 1 AS X FROM DUAL', {})
        return 'ok'
      },
    )

    expect(result).toBe('ok')
    expect(execute).toHaveBeenCalledWith(
      'SELECT 1 AS X FROM DUAL',
      {},
      expect.objectContaining({ autoCommit: false, outFormat: oracledb.OUT_FORMAT_OBJECT }),
    )
  })

  it('opções explícitas do caller vencem o default', async () => {
    const { connection, execute } = fakeConnection()

    await withOracleTransaction(
      async () => connection as unknown as OracleWriteConnection,
      async (tx) => {
        await tx.execute('SELECT 1 AS X FROM DUAL', {}, { outFormat: oracledb.OUT_FORMAT_ARRAY })
      },
    )

    expect(execute.mock.calls[0][2]).toMatchObject({ outFormat: oracledb.OUT_FORMAT_ARRAY })
  })
})
