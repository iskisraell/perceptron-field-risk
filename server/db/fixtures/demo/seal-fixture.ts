import { addMonths } from './build'
import { detUuid, sha256Hex } from './ids'

export type DemoSealStatus = 'ACTIVE' | 'EXPIRED'

export type DemoSealDefinition = {
  equipmentKey: string
  sourceInspectionKey: string
  status: DemoSealStatus
  index: number
}

export type DemoSealProjection = {
  sealId: string
  qrTokenId: string
  tokenHash: string
  sealHash: string
  prevSealHash: string | null
  validUntil: Date
  emittedAt: Date
  qrActive: boolean
}

type SealInspection = {
  key: string
  equipmentKey: string
  status: string
  reviewer?: unknown
}

export const DEMO_SEAL_DEFINITIONS: readonly DemoSealDefinition[] = [
  { equipmentKey: 'eq-trator-mf-6713', sourceInspectionKey: 'mf6713-2024-09', status: 'EXPIRED', index: 0 },
  { equipmentKey: 'eq-trator-mf-6713', sourceInspectionKey: 'mf6713-2026-03', status: 'ACTIVE', index: 1 },
  { equipmentKey: 'eq-plantadeira-tp4', sourceInspectionKey: 'tp4-2024-10', status: 'EXPIRED', index: 0 },
  { equipmentKey: 'eq-plantadeira-tp4', sourceInspectionKey: 'tp4-2025-09', status: 'ACTIVE', index: 1 },
]

/** Pure certificate + QR projection shared by the loader and fixture tests. */
export function deriveDemoSealProjection(
  definition: DemoSealDefinition,
  occurredAt: Date,
): DemoSealProjection {
  const validUntil = addMonths(occurredAt, 12)
  const tokenHash = sha256Hex(`demo-seal-token-${definition.equipmentKey}-${definition.index}`)
  const sealHash = sha256Hex(`demo-seal-hash-${definition.equipmentKey}-${definition.index}`)

  return {
    sealId: detUuid('seals', `${definition.equipmentKey}:${definition.index}`),
    qrTokenId: detUuid('qr', `${definition.equipmentKey}:${definition.index}`),
    tokenHash,
    sealHash,
    prevSealHash: definition.index === 1 ? sha256Hex(`demo-seal-hash-${definition.equipmentKey}-0`) : null,
    validUntil,
    emittedAt: new Date(occurredAt.getTime() + 3 * 24 * 60 * 60 * 1000),
    qrActive: definition.status === 'ACTIVE',
  }
}

/** Returns fixture drift instead of silently creating an invalid certificate chain. */
export function validateDemoSealDefinitions(
  equipmentKeys: readonly string[],
  inspections: readonly SealInspection[],
  definitions: readonly DemoSealDefinition[] = DEMO_SEAL_DEFINITIONS,
): string[] {
  const errors: string[] = []
  const equipmentSet = new Set(equipmentKeys)
  const inspectionsByKey = new Map(inspections.map((inspection) => [inspection.key, inspection]))
  const byEquipment = new Map<string, DemoSealDefinition[]>()

  for (const definition of definitions) {
    if (!equipmentSet.has(definition.equipmentKey)) {
      errors.push(`selo ${definition.equipmentKey}:${definition.index} aponta para equipamento ausente`)
    }

    const source = inspectionsByKey.get(definition.sourceInspectionKey)
    if (!source) {
      errors.push(`selo ${definition.equipmentKey}:${definition.index} aponta para vistoria ausente`)
    } else {
      if (source.equipmentKey !== definition.equipmentKey) {
        errors.push(`selo ${definition.equipmentKey}:${definition.index} aponta para vistoria de outro equipamento`)
      }
      if (source.status !== 'APPROVED_SEAL') {
        errors.push(`selo ${definition.equipmentKey}:${definition.index} não nasce de vistoria APPROVED_SEAL`)
      }
      if (definition.status === 'ACTIVE' && !source.reviewer) {
        errors.push(`selo ACTIVE ${definition.equipmentKey}:${definition.index} não tem decisão humana de origem`)
      }
    }

    const rows = byEquipment.get(definition.equipmentKey) ?? []
    rows.push(definition)
    byEquipment.set(definition.equipmentKey, rows)
  }

  for (const [equipmentKey, rows] of byEquipment) {
    const indexes = rows.map((row) => row.index).sort((a, b) => a - b)
    const expectedIndexes = indexes.map((_, index) => index)
    if (indexes.some((index, position) => index !== expectedIndexes[position])) {
      errors.push(`cadeia de selos ${equipmentKey} tem índices não sequenciais`)
    }
    if (rows.filter((row) => row.status === 'ACTIVE').length > 1) {
      errors.push(`equipamento ${equipmentKey} tem mais de um selo ACTIVE na fixture`)
    }
  }

  return errors
}
