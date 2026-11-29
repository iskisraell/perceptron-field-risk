/**
 * equipment-batch.test.ts — cadastro em lote com falha parcial por linha.
 * Unit-only: a store é um dublê; a violação de UNIQUE do Oracle é simulada (ORA-00001).
 */
import { describe, expect, it, vi } from 'vitest'

import { createEquipmentBatch } from './equipment-batch'
import { createEquipmentBatchSchema, MAX_EQUIPMENT_BATCH } from './validation'

const FARM = { id: 'farm-1', organizationId: 'org-1' }

function item(overrides: Record<string, unknown> = {}) {
  return { name: 'Trator 01', type: 'Trator', make: 'John Deere', model: '7230J', serialNumber: 'SN-1', ...overrides }
}

function makeDeps(opts: { duplicateSerials?: string[]; explodeOn?: string[] } = {}) {
  const created: Array<Record<string, unknown>> = []
  let seq = 0
  const store = {
    withTransaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})),
    createEquipment: vi.fn(async (_tx: unknown, params: Record<string, unknown>) => {
      if (opts.duplicateSerials?.includes(String(params.serialNumber))) {
        throw Object.assign(new Error('ORA-00001: unique constraint violated'), { errorNum: 1 })
      }
      if (opts.explodeOn?.includes(String(params.serialNumber))) throw new Error('ORA-03113: boom')
      created.push(params)
    }),
  }
  const onUnexpectedError = vi.fn()
  return { deps: { store: store as never, newId: () => `id-${++seq}`, onUnexpectedError }, created, store, onUnexpectedError }
}

describe('createEquipmentBatch', () => {
  it('cria todas as linhas válidas na fazenda/org e devolve ids por índice', async () => {
    const { deps, created } = makeDeps()
    const out = await createEquipmentBatch(deps, FARM, [item(), item({ name: 'Colheitadeira', serialNumber: 'SN-2', fabricationYear: 2021, totalOperatingHours: 1250.5 })])

    expect(out).toMatchObject({ total: 2, created: 2, failed: 0 })
    expect(out.results).toEqual([
      { index: 0, status: 'CREATED', id: 'id-1' },
      { index: 1, status: 'CREATED', id: 'id-2' },
    ])
    expect(created[1]).toMatchObject({
      organizationId: 'org-1',
      currentFarmId: 'farm-1',
      fabricationYear: 2021,
      totalOperatingHours: 1250.5,
      status: 'NEEDS_INITIAL_INSPECTION',
      operationModeDefault: 'CAMPO',
    })
  })

  it('aplica defaults (ano corrente, horas nulas) e apara espaços', async () => {
    const { deps, created } = makeDeps()
    await createEquipmentBatch(deps, FARM, [item({ name: '  Trator  ', serialNumber: '  SN-9 ' })])

    expect(created[0]).toMatchObject({ name: 'Trator', serialNumber: 'SN-9', fabricationYear: new Date().getFullYear(), totalOperatingHours: null })
  })

  it('linha inválida falha sozinha com INVALID e não derruba as outras', async () => {
    const { deps, store } = makeDeps()
    const out = await createEquipmentBatch(deps, FARM, [item({ make: '' }), item({ serialNumber: 'SN-2' }), 'lixo', item({ serialNumber: 'SN-3', fabricationYear: 1900 })])

    expect(out).toMatchObject({ total: 4, created: 1, failed: 3 })
    expect(out.results.map((row) => (row.status === 'FAILED' ? row.code : row.status))).toEqual(['INVALID', 'CREATED', 'INVALID', 'INVALID'])
    expect(store.createEquipment).toHaveBeenCalledTimes(1)
  })

  it('campos desconhecidos são rejeitados (schema estrito)', async () => {
    const { deps } = makeDeps()
    const out = await createEquipmentBatch(deps, FARM, [item({ currentFarmId: 'outra-fazenda' })])

    expect(out.results[0]).toMatchObject({ status: 'FAILED', code: 'INVALID' })
  })

  it('série repetida no mesmo lote: a primeira vale, as seguintes viram DUPLICATE_IN_BATCH', async () => {
    const { deps, store } = makeDeps()
    const out = await createEquipmentBatch(deps, FARM, [item(), item({ name: 'Outro' }), item({ serialNumber: ' SN-1 ' })])

    expect(out.results[0]).toMatchObject({ status: 'CREATED' })
    expect(out.results[1]).toMatchObject({ status: 'FAILED', code: 'DUPLICATE_IN_BATCH', message: expect.stringContaining('linha 1') })
    expect(out.results[2]).toMatchObject({ status: 'FAILED', code: 'DUPLICATE_IN_BATCH' })
    expect(store.createEquipment).toHaveBeenCalledTimes(1)
  })

  it('série já existente no banco (ORA-00001) vira DUPLICATE_SERIAL só naquela linha', async () => {
    const { deps } = makeDeps({ duplicateSerials: ['SN-2'] })
    const out = await createEquipmentBatch(deps, FARM, [item(), item({ serialNumber: 'SN-2' }), item({ serialNumber: 'SN-3' })])

    expect(out).toMatchObject({ created: 2, failed: 1 })
    expect(out.results[1]).toMatchObject({ status: 'FAILED', code: 'DUPLICATE_SERIAL' })
    expect(out.results[2]).toMatchObject({ status: 'CREATED' })
  })

  it('erro inesperado vira INTERNAL sem vazar a mensagem bruta e é logado', async () => {
    const { deps, onUnexpectedError } = makeDeps({ explodeOn: ['SN-2'] })
    const out = await createEquipmentBatch(deps, FARM, [item(), item({ serialNumber: 'SN-2' })])

    expect(out.results[1]).toMatchObject({ status: 'FAILED', code: 'INTERNAL' })
    expect(JSON.stringify(out.results[1])).not.toContain('ORA-03113')
    expect(onUnexpectedError).toHaveBeenCalledWith(1, expect.any(Error))
  })

  it('cada linha usa a própria transação', async () => {
    const { deps, store } = makeDeps()
    await createEquipmentBatch(deps, FARM, [item(), item({ serialNumber: 'SN-2' })])

    expect(store.withTransaction).toHaveBeenCalledTimes(2)
  })
})

describe('createEquipmentBatchSchema (envelope)', () => {
  const farmId = '0197a0b2-7c1e-7c3a-8f55-1c2d3e4f5a6b'

  it('aceita farmId uuid e 1..200 itens; itens ficam crus para validação por linha', () => {
    expect(createEquipmentBatchSchema.safeParse({ farmId, items: [{ qualquer: 'coisa' }] }).success).toBe(true)
  })

  it('rejeita lote vazio, acima do limite, sem farmId e chaves extras', () => {
    expect(createEquipmentBatchSchema.safeParse({ farmId, items: [] }).success).toBe(false)
    expect(createEquipmentBatchSchema.safeParse({ farmId, items: new Array(MAX_EQUIPMENT_BATCH + 1).fill({}) }).success).toBe(false)
    expect(createEquipmentBatchSchema.safeParse({ items: [{}] }).success).toBe(false)
    expect(createEquipmentBatchSchema.safeParse({ farmId, items: [{}], extra: 1 }).success).toBe(false)
  })
})
