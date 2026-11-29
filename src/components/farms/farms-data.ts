import type { Equipment, EquipmentProfile, ExpiringSeal, Farm, OperationalAlert, Operation } from '../../lib/api'
import { buildProducerOverview, type ProducerOverviewModel } from '../overview/overview-data'

export interface FarmOverview {
  farm: Farm
  overview: ProducerOverviewModel
  /** Equipamentos com selo `currentSeal.status === 'ACTIVE'` nesta fazenda (fato já vindo do perfil). */
  activeSeals: number
  /** Operações ativas/pausadas cujo equipamento tem `operationModeDefault !== 'TRANSPORTE'`. */
  inFieldCount: number
  /** Operações ativas/pausadas cujo equipamento tem `operationModeDefault === 'TRANSPORTE'`. */
  inTransitCount: number
}

/**
 * Agrega, por fazenda, os mesmos fatos que `buildProducerOverview` já lê para
 * a fazenda única do Dashboard — aqui só particionamos equipamento/selos/
 * alertas/operações por `farmId` antes de reaproveitar a mesma função. Nenhum
 * score, classificação ou elegibilidade de selo é recalculado aqui.
 */
export function buildFarmOverviews(
  farms: Farm[],
  equipment: Equipment[],
  profiles: Record<string, EquipmentProfile>,
  expiringSeals: ExpiringSeal[],
  openAlerts: OperationalAlert[],
  operations: Operation[],
): FarmOverview[] {
  return farms.map((farm) => {
    const farmEquipment = equipment.filter((item) => item.currentFarmId === farm.id)
    const farmEquipmentIds = new Set(farmEquipment.map((item) => item.id))
    const farmSeals = expiringSeals.filter((seal) => farmEquipmentIds.has(seal.equipmentId))
    const farmAlerts = openAlerts.filter((alert) => alert.farmId === farm.id)
    const farmOperations = operations.filter((operation) => operation.farmId === farm.id)

    const overview = buildProducerOverview(farmEquipment, profiles, farmSeals, farmAlerts, farmOperations)

    const activeSeals = farmEquipment.filter((item) => profiles[item.id]?.currentSeal?.status === 'ACTIVE').length
    const transitEquipmentIds = new Set(
      farmEquipment.filter((item) => item.operationModeDefault === 'TRANSPORTE').map((item) => item.id),
    )
    const inTransitCount = overview.activeOperations.filter((operation) => transitEquipmentIds.has(operation.equipmentId)).length
    const inFieldCount = overview.activeOperations.length - inTransitCount

    return { farm, overview, activeSeals, inFieldCount, inTransitCount }
  })
}

/** Valores distintos de `equipment.type` presentes na frota, ordenados. Não inventa categorias fixas. */
export function distinctEquipmentTypes(equipment: Equipment[]): string[] {
  const types = new Set<string>()
  for (const item of equipment) {
    if (item.type && item.type.trim() !== '') types.add(item.type.trim())
  }
  return Array.from(types).sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

/** UFs distintas das fazendas do produtor, ordenadas. */
export function distinctFarmUFs(farms: Farm[]): string[] {
  const ufs = new Set<string>()
  for (const farm of farms) {
    if (farm.uf) ufs.add(farm.uf)
  }
  return Array.from(ufs).sort((a, b) => a.localeCompare(b, 'pt-BR'))
}
