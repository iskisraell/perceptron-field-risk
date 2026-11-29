/**
 * risk-factors-panel.tsx — leitura de risco pelos 5 fatores da cartilha Sompo
 * (Incêndios, Avarias, Acidentes, Roubo e Furto, Limpeza).
 *
 * NÃO é um score novo: cada barra é uma contagem de equipamentos sobre fatos
 * já decididos pela API (axisSummary/compliance do perfil, alertas, risco
 * climático da fazenda, telemetria real de terceiro quando há crosswalk
 * confirmado). É uma lente de apresentação complementar ao score oficial de
 * 3 eixos (condição física / conformidade operacional / contexto), nunca um
 * substituto dele.
 */
import { useState } from 'react'
import type { Equipment, EquipmentProfile, OperationalAlert } from '../../lib/api'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import type { EquipmentTelemetryFact } from './use-fleet-telemetry'

/** Acima disso (alertas de direção/freada por 1.000h reais), a telemetria conta como sinal de acidente. */
const TELEMETRY_ACCIDENT_RATE_THRESHOLD = 100

/** Um equipamento que pontua no fator + o motivo em pt-BR — é isso, não o
 * equipamento em si, que o dono precisa ler pra entender o que reduz o score. */
interface RiskFactorItem {
  equipmentId: string
  /** O que foi analisado e por que isso pesa nesse fator — frase pronta pra leitura, não um rótulo técnico. */
  reason: string
}

interface RiskFactor {
  key: string
  label: string
  icon: string
  count: number
  items: RiskFactorItem[]
}

const BAR_COLOR = 'var(--color-danger)'

export function buildRiskFactors(
  equipment: Equipment[],
  profiles: Record<string, EquipmentProfile>,
  openAlerts: OperationalAlert[],
  weatherRiskLevel: string | null,
  telemetryByEquipment: Record<string, EquipmentTelemetryFact> = {},
): RiskFactor[] {
  const equipmentIds = new Set(equipment.map((item) => item.id))

  const climateExposedItems: RiskFactorItem[] =
    weatherRiskLevel === 'CRITICAL' || weatherRiskLevel === 'ATTENTION'
      ? equipment.map((item) => ({
          equipmentId: item.id,
          reason: `Fazenda com risco climático ${weatherRiskLevel === 'CRITICAL' ? 'crítico' : 'em atenção'} — clima seco/quente favorece incêndio na área da operação.`,
        }))
      : []

  const avariasItems: RiskFactorItem[] = []
  const limpezaItems: RiskFactorItem[] = []
  const acidentesByEquipment = new Map<string, string>()
  for (const item of equipment) {
    const profile = profiles[item.id]
    if (!profile) continue
    const inconsistent = profile.compliance?.inconsistentAxis
    const highClassification = profile.assetClassification === 'ALTO' || profile.assetClassification === 'CRITICO'

    if (inconsistent ? inconsistent.includes('physical_condition') : highClassification) {
      avariasItems.push({
        equipmentId: item.id,
        reason: inconsistent?.includes('physical_condition')
          ? 'Inconsistência na condição física identificada na vistoria — eixo de conformidade não bate com o esperado.'
          : 'Classificação de risco alta/crítica no perfil consolidado.',
      })
    }
    if (inconsistent ? inconsistent.includes('operational_compliance') : highClassification) {
      limpezaItems.push({
        equipmentId: item.id,
        reason: inconsistent?.includes('operational_compliance')
          ? 'Inconsistência de conformidade operacional identificada na vistoria — limpeza/organização fora do padrão esperado.'
          : 'Classificação de risco alta/crítica no perfil consolidado.',
      })
    }
    // Prioridade: histórico crítico > alerta crítico > telemetria — guarda só o
    // primeiro motivo encontrado, que já é suficiente pra explicar o porquê.
    if (profile.historyFlags?.some((flag) => flag.severity === 'CRITICAL')) {
      acidentesByEquipment.set(item.id, 'Ocorrência crítica registrada no histórico de vistorias do equipamento.')
    }
  }

  for (const alert of openAlerts) {
    if (alert.severity === 'CRITICAL' && alert.equipmentId && equipmentIds.has(alert.equipmentId) && !acidentesByEquipment.has(alert.equipmentId)) {
      acidentesByEquipment.set(alert.equipmentId, 'Alerta operacional crítico em aberto para esse equipamento.')
    }
  }
  // Telemetria real (Oracle, base de terceiro vinculada por crosswalk): alertas de
  // direção acima da velocidade + freada/aceleração brusca, normalizados por hora
  // real de uso. Acima do limiar, é comportamento de risco medido, não declarado.
  for (const item of equipment) {
    if (acidentesByEquipment.has(item.id)) continue
    const telemetry = telemetryByEquipment[item.id]
    if (!telemetry || telemetry.hours <= 0) continue
    const rate = ((telemetry.speedAlertCount + telemetry.harshEventCount) / telemetry.hours) * 1000
    if (rate >= TELEMETRY_ACCIDENT_RATE_THRESHOLD) {
      acidentesByEquipment.set(item.id, 'Telemetria mostra excesso de velocidade e/ou frenagem brusca acima do esperado para as horas operadas.')
    }
  }

  const roubosFurtosByEquipment = new Map<string, string>()
  for (const alert of openAlerts) {
    if (alert.type === 'GEOFENCE' && alert.equipmentId && !roubosFurtosByEquipment.has(alert.equipmentId)) {
      roubosFurtosByEquipment.set(alert.equipmentId, 'Saída da cerca operacional combinada registrada — equipamento fora da área esperada.')
    }
  }

  const toItems = (byEquipment: Map<string, string>): RiskFactorItem[] =>
    [...byEquipment.entries()].map(([equipmentId, reason]) => ({ equipmentId, reason }))

  return [
    { key: 'incendios', label: 'Incêndios', icon: 'local_fire_department', count: climateExposedItems.length, items: climateExposedItems },
    { key: 'avarias', label: 'Avarias', icon: 'build', count: avariasItems.length, items: avariasItems },
    { key: 'acidentes', label: 'Acidentes', icon: 'health_and_safety', count: acidentesByEquipment.size, items: toItems(acidentesByEquipment) },
    { key: 'roubo_furto', label: 'Roubo e furto', icon: 'fence', count: roubosFurtosByEquipment.size, items: toItems(roubosFurtosByEquipment) },
    { key: 'limpeza', label: 'Limpeza', icon: 'cleaning_services', count: limpezaItems.length, items: limpezaItems },
  ]
}

export function RiskFactorsPanel({ factors, totalEquipment }: { factors: RiskFactor[]; totalEquipment: number }) {
  const max = Math.max(1, ...factors.map((f) => f.count))
  const [openKey, setOpenKey] = useState<string | null>(null)

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Cartilha Sompo</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">Leitura por fator de risco</h2>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-danger-soft text-danger-dark">
          <Icon name="rule" className="text-[19px]" />
        </span>
      </div>

      {totalEquipment === 0 ? (
        <p className="m-0 mt-5 text-[13.5px] text-ink-muted">Sem equipamentos no escopo para calcular esta leitura.</p>
      ) : (
        <ul className="m-0 mt-5 flex list-none flex-col gap-1 p-0">
          {factors.map((factor) => {
            const isOpen = openKey === factor.key
            const canExpand = factor.count > 0
            return (
              <li key={factor.key} className="rounded-[10px]">
                <button
                  type="button"
                  disabled={!canExpand}
                  onClick={() => setOpenKey(isOpen ? null : factor.key)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 rounded-[10px] py-2 text-left transition enabled:hover:bg-surface-subtle disabled:cursor-default"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-surface-subtle text-ink-soft">
                    <Icon name={factor.icon} className="text-[16px]" />
                  </span>
                  <span className="w-[104px] shrink-0 text-[12.5px] font-bold text-ink">{factor.label}</span>
                  <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                    <span
                      className="block h-full rounded-full transition-all duration-500"
                      style={{ width: `${(factor.count / max) * 100}%`, backgroundColor: factor.count > 0 ? BAR_COLOR : 'transparent' }}
                    />
                  </span>
                  <span className="w-6 shrink-0 text-right text-[13px] font-extrabold tabular-nums text-ink-soft">{factor.count}</span>
                  <Icon
                    name="expand_more"
                    className={`shrink-0 text-[16px] transition ${canExpand ? 'text-ink-soft' : 'text-transparent'} ${isOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {isOpen && (() => {
                  // Olhar macro: os critérios de análise que pesam nesse fator,
                  // sem apontar caminhão/máquina — o dono lê o que reduz o
                  // score, não uma lista de ativos pra abrir um por um.
                  const criteria = [...new Set(factor.items.map((item) => item.reason))]
                  return (
                    <div className="m-0 mb-2 ml-11 border-l border-line py-1 pl-3">
                      <p className="m-0 px-2 py-1 text-[11.5px] font-bold text-ink-soft">
                        {factor.count} de {totalEquipment} equipamento{totalEquipment === 1 ? '' : 's'} da frota com sinal de {factor.label.toLowerCase()} — por isto:
                      </p>
                      <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
                        {criteria.map((reason) => (
                          <li key={reason} className="flex items-start gap-2 rounded-[8px] px-2 py-1">
                            <Icon name="chevron_right" className="mt-0.5 shrink-0 text-[13px] text-ink-soft/50" />
                            <span className="text-[12px] leading-snug text-ink-muted">{reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })()}
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
