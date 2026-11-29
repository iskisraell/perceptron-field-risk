import type { HeaderKpi } from '../ui/StickyKpiHeader'
import type { ProducerOverviewModel } from './overview-data'

/** KPIs de atenção da Visão Geral, no formato do StickyKpiHeader (cabeçalho fixo padrão). */
export function buildOverviewKpis({
  overview,
  activeSeals,
  fleetRiskAverage,
  riskScoreHistory,
  fieldCount,
  transitCount,
}: {
  overview: ProducerOverviewModel
  activeSeals: number | null
  fleetRiskAverage: number | null
  riskScoreHistory: number[]
  fieldCount: number
  transitCount: number
}): HeaderKpi[] {
  const previousScore = riskScoreHistory.length >= 2 ? riskScoreHistory[riskScoreHistory.length - 2] : null
  const scoreDelta = previousScore != null && fleetRiskAverage != null ? fleetRiskAverage - previousScore : null

  const kpis: HeaderKpi[] = [
    {
      id: 'equipamentos',
      label: 'Equipamentos',
      icon: 'agriculture',
      value: String(overview.totalEquipment),
      info: `${overview.profilesLoaded} com perfil consolidado`,
      tone: 'brand',
    },
    {
      id: 'selos',
      label: 'Selos em dia',
      icon: 'verified',
      value: activeSeals != null ? String(activeSeals) : '—',
      info: activeSeals == null ? 'Informação indisponível' : `de ${overview.totalEquipment} equipamentos`,
      tone: 'success',
    },
    {
      id: 'risco',
      label: 'Risco médio',
      icon: 'health_and_safety',
      value: fleetRiskAverage != null ? String(fleetRiskAverage) : '—',
      info: fleetRiskAverage != null ? 'último mês · menor é melhor' : 'Sem série operacional',
      tone: 'warning',
      trend: scoreDelta != null
        ? { direction: scoreDelta > 0 ? 'up' : scoreDelta < 0 ? 'down' : 'flat', label: `${scoreDelta > 0 ? '+' : ''}${scoreDelta}`, good: scoreDelta === 0 ? null : scoreDelta < 0 }
        : undefined,
    },
    {
      id: 'atencao',
      label: 'Atenção agora',
      icon: 'notifications_active',
      value: String(overview.attentionCount),
      info: overview.attentionCount === 0 ? 'Nenhum ponto prioritário' : 'ativos com um sinal para olhar',
      tone: overview.attentionCount > 0 ? 'danger' : 'neutral',
    },
    {
      id: 'campo',
      label: 'Em campo agora',
      icon: 'agriculture',
      value: String(fieldCount),
      info: fieldCount === 0 ? 'Nenhuma operação em campo' : 'equipamentos operando em campo',
      tone: 'brand',
    },
    {
      id: 'transito',
      label: 'Em trânsito agora',
      icon: 'local_shipping',
      value: String(transitCount),
      info: transitCount === 0 ? 'Nenhum transporte em curso' : 'equipamentos em transporte',
      tone: 'brand',
    },
  ]

  return kpis
}
