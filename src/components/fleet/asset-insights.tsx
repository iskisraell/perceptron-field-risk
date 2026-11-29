/**
 * asset-insights.tsx — bloco "03 · Ativos" da aba Frota.
 *
 * Responde "quais máquinas e caminhões precisam de atenção?" segmentando por
 * `operationModeDefault` (CAMPO = máquina agrícola, TRANSPORTE = caminhão),
 * mesma lógica dos dois lados. Cada card é uma lente sobre o mesmo fato —
 * ativo → problema → risco → impacto → ação — nunca um score novo:
 *
 *   utilização e horas trabalhadas vêm de `totalOperatingHours` (horímetro
 *   declarado) e da telemetria real (km/h, só quando há crosswalk confirmado
 *   com a base de terceiro); manutenção reaproveita `buildMaintenanceData`;
 *   falhas vêm de `historyFlags` (severidade CRITICAL) do perfil; comportamento
 *   é a mesma taxa de alerta de direção/freada por 1.000h usada em
 *   `risk-factors-panel`; ranking de risco e ativos críticos vêm de
 *   `assetScore`/`assetClassification`.
 *
 * Temperatura e consumo ficam de fora: não existe fonte desses dados no
 * backend hoje — nenhum bloco aqui declara um valor que a API não devolveu.
 */
import { Link } from 'react-router-dom'
import type { Classification, Equipment, EquipmentProfile } from '../../lib/api'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { buildMaintenanceData } from '../overview/maintenance-panel'
import type { EquipmentTelemetryFact } from '../overview/use-fleet-telemetry'

/** Acima disso (alertas de direção/freada por 1.000h reais), conta como comportamento de risco. Mesmo limiar de `risk-factors-panel`. */
const BEHAVIOR_RATE_THRESHOLD = 40

export interface AssetRow {
  equipmentId: string
  label: string
  value: string
  tone: ChipTone
}

export interface AssetInsights {
  utilization: AssetRow[]
  maintenance: AssetRow[]
  failures: AssetRow[]
  workedHours: AssetRow[]
  behavior: AssetRow[]
  riskRanking: AssetRow[]
  criticalAssets: AssetRow[]
}

const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  BAIXO: 'green',
  MODERADO: 'neutral',
  ALTO: 'amber',
  CRITICO: 'red',
}

function equipmentLabel(item: Equipment): string {
  return `${item.make} ${item.model}`
}

/** CAMPO = máquina agrícola, TRANSPORTE = caminhão. Sem `operationModeDefault` declarado, entra no lado Campo (maioria da frota hoje). */
export function groupByOperationMode(equipment: Equipment[]): { campo: Equipment[]; transporte: Equipment[] } {
  const campo: Equipment[] = []
  const transporte: Equipment[] = []
  for (const item of equipment) {
    if (item.operationModeDefault === 'TRANSPORTE') transporte.push(item)
    else campo.push(item)
  }
  return { campo, transporte }
}

export function buildAssetInsights(
  equipment: Equipment[],
  profiles: Record<string, EquipmentProfile>,
  telemetryByEquipment: Record<string, EquipmentTelemetryFact>,
): AssetInsights {
  const utilization = equipment
    .map((item) => ({ item, fact: telemetryByEquipment[item.id] }))
    .filter((row): row is { item: Equipment; fact: EquipmentTelemetryFact } => Boolean(row.fact && row.fact.hours > 0))
    .sort((a, b) => b.fact.hours - a.fact.hours)
    .slice(0, 5)
    .map(({ item, fact }) => ({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: `${fact.km.toFixed(0)} km · ${fact.hours.toFixed(0)}h reais`,
      tone: 'neutral' as ChipTone,
    }))

  const maintenance = buildMaintenanceData(equipment, profiles)
    .pending.slice(0, 5)
    .map((entry) => ({
      equipmentId: entry.equipmentId,
      label: entry.label,
      value: entry.reason,
      tone: CLASSIFICATION_TONE[entry.classification],
    }))

  const failures: AssetRow[] = []
  for (const item of equipment) {
    const profile = profiles[item.id]
    const critical = profile?.historyFlags?.filter((flag) => flag.severity === 'CRITICAL') ?? []
    if (critical.length === 0) continue
    failures.push({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: critical.length === 1 ? critical[0].detail : `${critical.length} falhas críticas registradas`,
      tone: 'red',
    })
  }
  failures.sort((a, b) => a.label.localeCompare(b.label))

  const workedHours = equipment
    .filter((item): item is Equipment & { totalOperatingHours: number } => item.totalOperatingHours != null)
    .sort((a, b) => b.totalOperatingHours - a.totalOperatingHours)
    .slice(0, 5)
    .map((item) => ({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: `${item.totalOperatingHours}h no horímetro`,
      tone: 'neutral' as ChipTone,
    }))

  const behavior = equipment
    .map((item) => ({ item, fact: telemetryByEquipment[item.id] }))
    .filter((row): row is { item: Equipment; fact: EquipmentTelemetryFact } => Boolean(row.fact && row.fact.hours > 0))
    .map(({ item, fact }) => ({ item, fact, rate: ((fact.speedAlertCount + fact.harshEventCount) / fact.hours) * 1000 }))
    .filter((row) => row.rate > 0)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 5)
    .map(({ item, fact, rate }) => ({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: `${fact.speedAlertCount + fact.harshEventCount} alertas de direção · ${rate.toFixed(0)}/1.000h`,
      tone: (rate >= BEHAVIOR_RATE_THRESHOLD ? 'red' : 'amber') as ChipTone,
    }))

  const riskRanking = equipment
    .map((item) => ({ item, profile: profiles[item.id] }))
    .filter((row): row is { item: Equipment; profile: EquipmentProfile } => Boolean(row.profile))
    .sort((a, b) => b.profile.assetScore - a.profile.assetScore)
    .slice(0, 5)
    .map(({ item, profile }) => ({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: `Score ${profile.assetScore} · ${profile.trend === 'PIORANDO' ? 'piorando' : profile.trend === 'MELHORANDO' ? 'melhorando' : 'estável'}`,
      tone: CLASSIFICATION_TONE[profile.assetClassification],
    }))

  const criticalAssets = equipment
    .map((item) => ({ item, profile: profiles[item.id] }))
    .filter((row): row is { item: Equipment; profile: EquipmentProfile } => row.profile?.assetClassification === 'CRITICO')
    .map(({ item, profile }) => ({
      equipmentId: item.id,
      label: equipmentLabel(item),
      value: `Score ${profile.assetScore}`,
      tone: 'red' as ChipTone,
    }))

  return { utilization, maintenance, failures, workedHours, behavior, riskRanking, criticalAssets }
}

function RankingCard({ icon, title, question, rows, emptyText }: { icon: string; title: string; question: string; rows: AssetRow[]; emptyText: string }) {
  return (
    <Card className="flex h-full min-w-0 flex-col p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 truncate text-[11px] font-bold uppercase tracking-[0.1em] text-brand">{title}</p>
          <h3 className="m-0 mt-1 text-[13.5px] font-bold leading-snug text-ink">{question}</h3>
        </div>
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-subtle text-ink-soft">
          <Icon name={icon} className="text-[16px]" />
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 mt-3 text-[12px] text-ink-muted">{emptyText}</p>
      ) : (
        <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0">
          {rows.map((row) => (
            <li key={row.equipmentId}>
              <Link
                to={`/equipment/${row.equipmentId}`}
                className="flex items-center gap-2 rounded-[9px] px-2 py-1.5 transition hover:bg-surface-subtle"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-bold text-ink">{row.label}</span>
                  <span className="block truncate text-[11px] text-ink-muted">{row.value}</span>
                </span>
                <Chip tone={row.tone} className="shrink-0">{row.tone === 'red' ? 'Crítico' : row.tone === 'amber' ? 'Atenção' : row.tone === 'green' ? 'Ok' : '—'}</Chip>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Grade das 7 lentes disponíveis (sem temperatura/consumo — sem fonte de dado). */
export function AssetInsightsGrid({ insights }: { insights: AssetInsights }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
      <RankingCard icon="speed" title="Utilização" question="Quem mais rodou (telemetria real)" rows={insights.utilization} emptyText="Sem telemetria vinculada no filtro atual." />
      <RankingCard icon="build" title="Manutenção" question="Quem pede manutenção" rows={insights.maintenance} emptyText="Nenhum ativo pendente." />
      <RankingCard icon="report" title="Falhas" question="Quem tem falha crítica registrada" rows={insights.failures} emptyText="Sem falha crítica registrada." />
      <RankingCard icon="schedule" title="Horas trabalhadas" question="Maior horímetro acumulado" rows={insights.workedHours} emptyText="Sem horímetro registrado." />
      <RankingCard icon="warning" title="Comportamento" question="Direção mais arriscada (telemetria real)" rows={insights.behavior} emptyText="Sem alerta de direção no filtro atual." />
      <RankingCard icon="trending_up" title="Ranking de risco" question="Score mais alto (pior) primeiro" rows={insights.riskRanking} emptyText="Sem perfil calculado ainda." />
      <RankingCard icon="priority_high" title="Ativos críticos" question="Classificação crítica agora" rows={insights.criticalAssets} emptyText="Nenhum ativo em classificação crítica." />
    </div>
  )
}
