/**
 * equipment-update.test.ts — edição só enquanto o ativo não tem vistoria.
 */
import { describe, expect, it, vi } from 'vitest'

import { updateEquipmentIdentity } from './equipment-update'
import { updateEquipmentSchema } from './validation'

const CURRENT = {
  id: 'eq-1',
  status: 'NEEDS_INITIAL_INSPECTION',
  name: 'Trator 1',
  type: 'Trator',
  make: 'John Deere',
  model: '7230J',
  serialNumber: 'SN-1',
  fabricationYear: 2020,
  totalOperatingHours: 100 as number | null,
}

function makeStore(opts: { applied?: boolean; error?: Error } = {}) {
  const updateFn = vi.fn(async () => {
    if (opts.error) throw opts.error
    return opts.applied ?? true
  })
  return {
    store: { withTransaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})), updateEquipmentIdentity: updateFn } as never,
    updateFn,
  }
}

describe('updateEquipmentIdentity', () => {
  it('aplica o patch por cima do estado atual', async () => {
    const { store, updateFn } = makeStore()
    const out = await updateEquipmentIdentity(store, CURRENT, { serialNumber: 'SN-2', totalOperatingHours: null })

    expect(out).toBe('UPDATED')
    expect(updateFn).toHaveBeenCalledWith(expect.anything(), {
      id: 'eq-1',
      name: 'Trator 1',
      type: 'Trator',
      make: 'John Deere',
      model: '7230J',
      serialNumber: 'SN-2',
      fabricationYear: 2020,
      totalOperatingHours: null,
    })
  })

  it('ativo que já passou da vistoria inicial fica LOCKED e nem toca o banco', async () => {
    const { store, updateFn } = makeStore()
    const out = await updateEquipmentIdentity(store, { ...CURRENT, status: 'PENDING_REVIEW' }, { name: 'Novo' })

    expect(out).toBe('LOCKED')
    expect(updateFn).not.toHaveBeenCalled()
  })

  it('corrida: a vistoria entrou entre a leitura e o UPDATE (0 linhas) vira LOCKED', async () => {
    const { store } = makeStore({ applied: false })
    expect(await updateEquipmentIdentity(store, CURRENT, { name: 'Novo' })).toBe('LOCKED')
  })

  it('série já usada por outro ativo (ORA-00001) vira DUPLICATE_SERIAL; outros erros sobem', async () => {
    const dup = makeStore({ error: Object.assign(new Error('ORA-00001'), { errorNum: 1 }) })
    expect(await updateEquipmentIdentity(dup.store, CURRENT, { serialNumber: 'SN-9' })).toBe('DUPLICATE_SERIAL')

    const boom = makeStore({ error: new Error('ORA-03113') })
    await expect(updateEquipmentIdentity(boom.store, CURRENT, { name: 'x' })).rejects.toThrow('ORA-03113')
  })
})

describe('updateEquipmentSchema', () => {
  it('exige ao menos um campo, rejeita chaves extras e aceita horas null', () => {
    expect(updateEquipmentSchema.safeParse({}).success).toBe(false)
    expect(updateEquipmentSchema.safeParse({ status: 'APPROVED_SEAL' }).success).toBe(false)
    expect(updateEquipmentSchema.safeParse({ currentFarmId: 'x' }).success).toBe(false)
    expect(updateEquipmentSchema.safeParse({ totalOperatingHours: null }).success).toBe(true)
    expect(updateEquipmentSchema.safeParse({ fabricationYear: 1900 }).success).toBe(false)
  })
})
