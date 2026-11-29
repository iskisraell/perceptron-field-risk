import type {
  Classification,
  Equipment,
  EquipmentProfile,
  ExpiringSeal,
  OperationalAlert,
  Operation,
  Trend,
} from '../../lib/api'

export type OverviewTone = 'red' | 'amber' | 'green' | 'neutral'

export interface OverviewAttention {
  id: string
  equipmentId: string
  title: string
  subtitle: string
  tone: OverviewTone
  score: number | null
  priority: number
}

export interface HealthDistributionItem {
  classification: Classification
  count: number
  percentage: number
}

export interface TrendDistributionItem {
  trend: Trend
  count: number
  percentage: number
}

export interface ProducerOverviewModel {
  totalEquipment: number
  profilesLoaded: number
  healthAverage: number | null
  healthDistribution: HealthDistributionItem[]
  trendDistribution: TrendDistributionItem[]
  attention: OverviewAttention[]
  attentionCount: number
  expiringSeals: ExpiringSeal[]
  openAlerts: OperationalAlert[]
  activeOperations: Operation[]
  recentOperation: Operation | null
}

const CLASSIFICATION_ORDER: Classification[] = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO']
const TREND_ORDER: Trend[] = ['MELHORANDO', 'ESTAVEL', 'PIORANDO', 'INSUFICIENTE']

/**
 * Monta somente uma leitura de apresentação. Os scores, classificações,
 * tendências e vencimentos continuam sendo fatos fornecidos pela API.
 */
export function buildProducerOverview(
  equipment: Equipment[],
  profiles: Record<string, EquipmentProfile>,
  expiringSeals: ExpiringSeal[],
  openAlerts: OperationalAlert[],
  operations: Operation[],
): ProducerOverviewModel {
  const profileRows = equipment
    .map((item) => ({ equipment: item, profile: profiles[item.id] }))
    .filter((row): row is { equipment: Equipment; profile: EquipmentProfile } => row.profile != null)

  const classificationCounts = new Map<Classification, number>(CLASSIFICATION_ORDER.map((item) => [item, 0]))
  const trendCounts = new Map<Trend, number>(TREND_ORDER.map((item) => [item, 0]))
  let scoreTotal = 0

  for (const { profile } of profileRows) {
    classificationCounts.set(profile.assetClassification, (classificationCounts.get(profile.assetClassification) ?? 0) + 1)
    trendCounts.set(profile.trend, (trendCounts.get(profile.trend) ?? 0) + 1)
    scoreTotal += profile.assetScore
  }

  const profilesLoaded = profileRows.length
  const healthDistribution = CLASSIFICATION_ORDER.map((classification) => ({
    classification,
    count: classificationCounts.get(classification) ?? 0,
    percentage: profilesLoaded > 0 ? Math.round(((classificationCounts.get(classification) ?? 0) / profilesLoaded) * 100) : 0,
  }))
  const trendDistribution = TREND_ORDER.map((trend) => ({
    trend,
    count: trendCounts.get(trend) ?? 0,
    percentage: profilesLoaded > 0 ? Math.round(((trendCounts.get(trend) ?? 0) / profilesLoaded) * 100) : 0,
  }))

  const attention = equipment
    .map((item) => createAttention(item, profiles[item.id], expiringSeals, openAlerts))
    .filter((item): item is OverviewAttention => item != null)
    .sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title, 'pt-BR'))

  const activeOperations = canonicalOpenOperations(operations)
  const recentOperation = operations
    .filter((operation) => operation.status === 'FINISHED' || operation.status === 'CANCELLED')
    .sort((a, b) => new Date(b.finishedAt ?? b.updatedAt).getTime() - new Date(a.finishedAt ?? a.updatedAt).getTime())[0]
    ?? operations[0]
    ?? null

  return {
    totalEquipment: equipment.length,
    profilesLoaded,
    healthAverage: profilesLoaded > 0 ? Math.round(scoreTotal / profilesLoaded) : null,
    healthDistribution,
    trendDistribution,
    attention,
    attentionCount: attention.length,
    expiringSeals,
    openAlerts,
    activeOperations,
    recentOperation,
  }
}

/**
 * A API mantém o ledger completo para rastreabilidade. O dashboard do produtor
 * precisa da projeção operacional: uma linha vigente por equipamento. O último
 * estado atualizado vence somente como fallback visual; a integridade é garantida
 * pelo comando idempotente no backend.
 */
function canonicalOpenOperations(operations: Operation[]): Operation[] {
  const current = new Map<string, Operation>()
  for (const operation of operations) {
    if (operation.status !== 'ACTIVE' && operation.status !== 'PAUSED' && operation.status !== 'START_PENDING') continue
    const previous = current.get(operation.equipmentId)
    if (!previous || new Date(operation.updatedAt).getTime() > new Date(previous.updatedAt).getTime()) current.set(operation.equipmentId, operation)
  }
  return Array.from(current.values()).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
}

function createAttention(
  equipment: Equipment,
  profile: EquipmentProfile | undefined,
  expiringSeals: ExpiringSeal[],
  openAlerts: OperationalAlert[],
): OverviewAttention | null {
  const reasons: string[] = []
  let priority = 0
  let tone: OverviewTone = 'neutral'

  const equipmentAlerts = openAlerts.filter((alert) => alert.equipmentId === equipment.id)
  const criticalAlert = equipmentAlerts.find((alert) => alert.severity === 'CRITICAL')
  const warningAlert = equipmentAlerts.find((alert) => alert.severity === 'WARNING')

  if (criticalAlert) {
    reasons.push(criticalAlert.title)
    priority = Math.max(priority, 100)
    tone = 'red'
  } else if (warningAlert) {
    reasons.push(warningAlert.title)
    priority = Math.max(priority, 70)
    tone = 'amber'
  }

  if (!profile) {
    reasons.push(equipment.hasProfile ? 'Perfil indisponível para leitura' : 'Ainda sem perfil consolidado')
    priority = Math.max(priority, equipment.hasProfile ? 55 : 45)
    tone = tone === 'red' ? tone : 'neutral'
  } else {
    if (profile.assetClassification === 'CRITICO') {
      reasons.push('Perfil do ativo crítico')
      priority = Math.max(priority, 95)
      tone = 'red'
    } else if (profile.assetClassification === 'ALTO') {
      reasons.push('Perfil do ativo alto')
      priority = Math.max(priority, 82)
      tone = tone === 'red' ? tone : 'red'
    }

    if (profile.trend === 'PIORANDO') {
      reasons.push('Tendência piorando')
      priority = Math.max(priority, 76)
      tone = tone === 'red' ? tone : 'amber'
    }

    if (profile.awaitingReview || profile.needsHumanReview || equipment.status === 'PENDING_REVIEW') {
      reasons.push('Aguardando revisão')
      priority = Math.max(priority, 73)
      tone = tone === 'red' ? tone : 'amber'
    }

    if (!profile.seal.eligible || profile.currentSeal?.status !== 'ACTIVE') {
      reasons.push('Selo não vigente')
      priority = Math.max(priority, 55)
      tone = tone === 'red' ? tone : 'amber'
    }
  }

  const expiring = expiringSeals.find((seal) => seal.equipmentId === equipment.id)
  if (expiring) {
    reasons.push(`Selo vence em ${expiring.daysToExpiry} dias`)
    priority = Math.max(priority, expiring.daysToExpiry <= 30 ? 80 : 62)
    tone = tone === 'red' ? tone : 'amber'
  }

  if (reasons.length === 0) return null

  return {
    id: `attention-${equipment.id}`,
    equipmentId: equipment.id,
    title: `${equipment.make} ${equipment.model}`,
    subtitle: reasons.slice(0, 2).join(' · '),
    tone,
    score: profile?.assetScore ?? null,
    priority,
  }
}
