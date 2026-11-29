import type { OracleEquipmentCrosswalk } from './contracts'

/**
 * Crosswalk explícito e versionável para a demo.
 *
 * O default é vazio de propósito: nome/modelo/serial do fixture agrícola não
 * provam vínculo com FROTA_ID rodoviário. A ativação exige configuração externa
 * autorizada e auditável, sem copiar a tabela legada para o app.
 */
const CROSSWALK_ENV = 'ORACLE_EQUIPMENT_CROSSWALK_JSON'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCrosswalk(value: unknown): OracleEquipmentCrosswalk | null {
  if (!isObject(value)) return null
  if (typeof value.equipmentId !== 'string' || typeof value.frotaId !== 'string') return null
  if (value.sourceSystem !== 'ORACLE_LEGACY') return null
  if (!['PENDING', 'CONFIRMED', 'EXPIRED', 'CONFLICT'].includes(String(value.status))) return null
  if (typeof value.confidence !== 'number' || value.confidence < 0 || value.confidence > 1) return null

  return {
    equipmentId: value.equipmentId,
    sourceSystem: 'ORACLE_LEGACY',
    frotaId: value.frotaId,
    contratoId: typeof value.contratoId === 'string' ? value.contratoId : null,
    clienteId: typeof value.clienteId === 'string' ? value.clienteId : null,
    validFrom: typeof value.validFrom === 'string' ? value.validFrom : null,
    validTo: typeof value.validTo === 'string' ? value.validTo : null,
    confidence: value.confidence,
    status: value.status as OracleEquipmentCrosswalk['status'],
    justification: typeof value.justification === 'string' ? value.justification : '',
  }
}

export function resolveOracleEquipmentCrosswalk(equipmentId: string): OracleEquipmentCrosswalk | null {
  const raw = process.env[CROSSWALK_ENV]
  if (!raw) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${CROSSWALK_ENV} inválido: JSON não pôde ser lido`, { cause: error })
  }

  if (!Array.isArray(parsed)) throw new Error(`${CROSSWALK_ENV} inválido: esperada uma lista`)
  const entry = parsed.map(parseCrosswalk).find((crosswalk) => crosswalk?.equipmentId === equipmentId)
  return entry ?? null
}
