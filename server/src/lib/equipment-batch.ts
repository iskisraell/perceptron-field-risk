/**
 * equipment-batch.ts — cadastro de equipamentos em lote (onboarding: loop e planilha).
 *
 * Cada linha é validada e gravada em transação própria: uma linha inválida ou com
 * série duplicada não derruba as demais. O resultado é por linha (índice 0-based do
 * array enviado) para o cliente corrigir e reenviar só as que falharam.
 */
import { batchEquipmentItemSchema } from './validation'
import { isOracleUniqueViolation, type OracleAppStore } from './oracle-app-store'

export type EquipmentBatchFailureCode = 'INVALID' | 'DUPLICATE_IN_BATCH' | 'DUPLICATE_SERIAL' | 'INTERNAL'

export type EquipmentBatchRowResult =
  | { index: number; status: 'CREATED'; id: string }
  | { index: number; status: 'FAILED'; code: EquipmentBatchFailureCode; message: string }

export interface EquipmentBatchResult {
  total: number
  created: number
  failed: number
  results: EquipmentBatchRowResult[]
}

type BatchStore = Pick<OracleAppStore, 'withTransaction' | 'createEquipment'>

export interface EquipmentBatchDeps {
  store: BatchStore
  newId: () => string
  /** Log de falhas inesperadas (sem expor o erro bruto ao cliente). */
  onUnexpectedError?: (index: number, err: unknown) => void
}

function describeInvalid(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const first = error.issues[0]
  const field = first?.path.length ? String(first.path[0]) : null
  return field ? `Campo "${field}" inválido: ${first?.message ?? 'valor incorreto'}` : 'Dados do equipamento inválidos'
}

export async function createEquipmentBatch(
  deps: EquipmentBatchDeps,
  farm: { id: string; organizationId: string },
  rawItems: unknown[],
): Promise<EquipmentBatchResult> {
  const results: EquipmentBatchRowResult[] = new Array(rawItems.length)
  const firstIndexBySerial = new Map<string, number>()

  for (let index = 0; index < rawItems.length; index += 1) {
    const parsed = batchEquipmentItemSchema.safeParse(rawItems[index])
    if (!parsed.success) {
      results[index] = { index, status: 'FAILED', code: 'INVALID', message: describeInvalid(parsed.error) }
      continue
    }
    const item = parsed.data

    const seenAt = firstIndexBySerial.get(item.serialNumber)
    if (seenAt !== undefined) {
      results[index] = {
        index,
        status: 'FAILED',
        code: 'DUPLICATE_IN_BATCH',
        message: `Número de série repetido (já informado na linha ${seenAt + 1})`,
      }
      continue
    }
    firstIndexBySerial.set(item.serialNumber, index)

    const id = deps.newId()
    try {
      await deps.store.withTransaction((tx) =>
        deps.store.createEquipment(tx, {
          id,
          organizationId: farm.organizationId,
          currentFarmId: farm.id,
          name: item.name,
          type: item.type ?? 'Trator',
          make: item.make,
          model: item.model,
          serialNumber: item.serialNumber,
          fabricationYear: item.fabricationYear ?? new Date().getFullYear(),
          totalOperatingHours: item.totalOperatingHours ?? null,
          operationModeDefault: item.operationModeDefault ?? 'CAMPO',
          status: 'NEEDS_INITIAL_INSPECTION',
        }),
      )
      results[index] = { index, status: 'CREATED', id }
    } catch (err) {
      if (isOracleUniqueViolation(err)) {
        results[index] = { index, status: 'FAILED', code: 'DUPLICATE_SERIAL', message: 'Número de série já cadastrado' }
      } else {
        deps.onUnexpectedError?.(index, err)
        results[index] = { index, status: 'FAILED', code: 'INTERNAL', message: 'Falha ao salvar este equipamento. Tente novamente.' }
      }
    }
  }

  const created = results.filter((row) => row.status === 'CREATED').length
  return { total: results.length, created, failed: results.length - created, results }
}
