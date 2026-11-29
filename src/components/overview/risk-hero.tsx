/**
 * risk-hero.tsx — zona de destaque da Visão Geral: índice operacional,
 * cobertura de selo e distribuição de classificação, em números grandes.
 *
 * O índice é uma leitura derivada no cliente (fórmula documentada abaixo),
 * NUNCA um valor persistido — combina fatos que o backend já decide
 * (score do perfil, selo, clima, alerta aberto) com telemetria real quando
 * há crosswalk confirmado. Não substitui o `assetScore` da vistoria.
 *
 * Usa só os tokens de tema do app (Card, Chip, cores --color-*), para
 * respeitar claro/escuro do usuário em vez de uma paleta fixa.
 */
import { useState } from 'react'
import type { Classification } from '../../lib/api'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import type { EquipmentTelemetryFact } from './use-fleet-telemetry'
import type { HealthDistributionItem } from './overview-data'

type SectionKey = 'index' | 'seal' | 'classification'

function SectionToggle({ id, label, open, onToggle }: { id: SectionKey; label: string; open: boolean; onToggle: (id: SectionKey) => void }) {
  return (
    <button
      type="button"
      onClick={() => onToggle(id)}
      aria-expanded={open}
      aria-label={`${label}, ver detalhe`}
      className="flex w-full items-center justify-between gap-2 text-left"
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand">{label}</span>
      <span className={`grid size-5 shrink-0 place-items-center rounded-full transition-colors ${open ? 'bg-brand-site text-white' : 'bg-surface-subtle text-ink-soft hover:bg-brand-soft hover:text-brand-dark'}`}>
        <Icon name="expand_more" className={`text-[15px] transition-transform ${open ? 'rotate-180' : ''}`} />
      </span>
    </button>
  )
}

const CLASSIFICATION_VAR: Record<Classification, string> = {
  BAIXO: 'var(--color-success-dark)',
  MODERADO: 'var(--color-warning-dark)',
  ALTO: 'var(--color-warning-dark)',
  CRITICO: 'var(--color-danger-dark)',
}
const CLASSIFICATION_LABEL: Record<Classification, string> = {
  BAIXO: 'Baixo', MODERADO: 'Moderado', ALTO: 'Alto', CRITICO: 'Crítico',
}

/** Cor do anel de cobertura do selo na mesma escala semântica da classificação
 * (verde/âmbar/vermelho) — cobertura é "quanto maior, melhor", o inverso do
 * score de risco, então os limiares aqui são os próprios, não os de `scoreColor`. */
function sealCoverageVar(percent: number): string {
  if (percent >= 80) return 'var(--color-success-dark)'
  if (percent >= 50) return 'var(--color-warning-dark)'
  return 'var(--color-danger-dark)'
}

const TELEMETRY_ACCIDENT_RATE_THRESHOLD = 100

export interface OperationalIndexInput {
  telemetryByEquipment: Record<string, EquipmentTelemetryFact>
  healthAverage: number | null
  weatherRiskLevel: string | null
  activeSeals: number | null
  totalEquipment: number
  hasCriticalOpenAlert: boolean
}

export interface OperationalIndexResult {
  value: number
  status: 'baixo' | 'moderado' | 'alto'
  tone: ChipTone
  weights: { label: string; percent: number; varColor: string }[]
}

function averageBehaviorRate(byEquipment: Record<string, EquipmentTelemetryFact>): number | null {
  const rates = Object.values(byEquipment)
    .filter((fact) => fact.hours > 0)
    .map((fact) => ((fact.speedAlertCount + fact.harshEventCount) / fact.hours) * 1000)
  if (rates.length === 0) return null
  return rates.reduce((sum, rate) => sum + rate, 0) / rates.length
}

export function computeOperationalIndex(input: OperationalIndexInput): OperationalIndexResult | null {
  const behaviorRate = averageBehaviorRate(input.telemetryByEquipment)
  const hasScore = input.healthAverage != null
  if (behaviorRate == null && !hasScore) return null

  const behaviorScore = behaviorRate == null ? null : Math.min(100, (behaviorRate / TELEMETRY_ACCIDENT_RATE_THRESHOLD) * 40)
  const scoreScore = input.healthAverage ?? null
  const climateScore = input.weatherRiskLevel === 'CRITICAL' ? 100 : input.weatherRiskLevel === 'ATTENTION' ? 55 : input.weatherRiskLevel === 'NORMAL' ? 10 : null
  const sealGapScore = input.totalEquipment > 0 && input.activeSeals != null
    ? Math.round((1 - input.activeSeals / input.totalEquipment) * 100)
    : null
  const alertScore = input.hasCriticalOpenAlert ? 100 : 0

  const weighted: { value: number; weight: number; label: string; varColor: string }[] = []
  if (behaviorScore != null) weighted.push({ value: behaviorScore, weight: 0.3, label: 'Comportamento real', varColor: 'var(--color-danger)' })
  if (scoreScore != null) weighted.push({ value: scoreScore, weight: 0.25, label: 'Score da vistoria', varColor: 'var(--color-brand-site)' })
  if (climateScore != null) weighted.push({ value: climateScore, weight: 0.2, label: 'Clima', varColor: 'var(--color-warning)' })
  if (sealGapScore != null) weighted.push({ value: sealGapScore, weight: 0.15, label: 'Selo ausente', varColor: 'var(--color-danger-dark)' })
  weighted.push({ value: alertScore, weight: 0.1, label: 'Alerta aberto', varColor: 'var(--color-ink-soft)' })

  const totalWeight = weighted.reduce((sum, w) => sum + w.weight, 0)
  if (totalWeight === 0) return null
  const value = Math.round(weighted.reduce((sum, w) => sum + w.value * w.weight, 0) / totalWeight)
  const status = value <= 30 ? 'baixo' : value <= 60 ? 'moderado' : 'alto'

  return {
    value,
    status,
    tone: status === 'alto' ? 'red' : status === 'moderado' ? 'amber' : 'green',
    weights: weighted.map((w) => ({ label: w.label, percent: Math.round((w.weight / totalWeight) * 100), varColor: w.varColor })),
  }
}

function Donut({ distribution, total }: { distribution: HealthDistributionItem[]; total: number }) {
  const size = 136
  const radius = 52
  const strokeWidth = 11
  const circumference = 2 * Math.PI * radius
  let offset = 0
  const segments = distribution.filter((item) => item.count > 0)

  return (
    <div className="flex items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--color-surface-subtle)" strokeWidth={strokeWidth} />
          {segments.map((item) => {
            const length = (item.count / total) * circumference
            const dasharray = `${length} ${circumference - length}`
            const dashoffset = -offset
            offset += length
            return (
              <circle
                key={item.classification}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={CLASSIFICATION_VAR[item.classification]}
                strokeWidth={strokeWidth}
                strokeDasharray={dasharray}
                strokeDashoffset={dashoffset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            )
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-[27px] font-extrabold text-ink">{total}</span>
          <span className="text-[9px] uppercase text-ink-soft">ativos</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 text-[11px]">
        {distribution.map((item) => (
          <div key={item.classification} className="flex items-center gap-1.5">
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: CLASSIFICATION_VAR[item.classification] }} />
            <span className="text-ink-muted">{CLASSIFICATION_LABEL[item.classification]}</span>
            <span className="ml-auto font-mono font-bold text-ink">{item.count}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function RiskHero({
  index,
  activeSeals,
  totalEquipment,
  totalKm,
  telemetrySampleSize,
  healthDistribution,
  profilesLoaded,
  loading = false,
}: {
  index: OperationalIndexResult | null
  activeSeals: number | null
  totalEquipment: number
  totalKm: number
  telemetrySampleSize: number
  healthDistribution: HealthDistributionItem[]
  profilesLoaded: number
  loading?: boolean
}) {
  const [openSection, setOpenSection] = useState<SectionKey | null>(null)
  const toggleSection = (id: SectionKey) => setOpenSection((current) => (current === id ? null : id))

  const sealPercent = activeSeals != null && totalEquipment > 0 ? Math.round((activeSeals / totalEquipment) * 100) : null
  // Mesmo raio/traço do Donut de classificação (size=136, r=52, strokeWidth=11) —
  // os dois anéis da Visão Geral seguem a mesma medida.
  const ringCircumference = 2 * Math.PI * 52

  if (loading) {
    return (
      <Card className="grid animate-pulse gap-6 p-6 sm:p-8 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand">Índice de risco operacional</span>
          <p className="mt-3 text-[13px] text-ink-muted">Calculando a partir do perfil, telemetria e clima da frota…</p>
        </div>
        <div className="border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand">Cobertura do selo</span>
          <div className="mx-auto mt-4 h-[136px] w-[136px] rounded-full border-[11px] border-line" />
        </div>
        <div className="border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand">Classificação</span>
          <div className="mx-auto mt-4 h-[136px] w-[136px] rounded-full border-[11px] border-line" />
        </div>
      </Card>
    )
  }

  return (
    <Card className="relative overflow-hidden p-6 sm:p-8">
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-brand-site" />
      <p className="m-0 mb-5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-soft">
        <Icon name="expand_more" className="text-[13px]" /> Toque no círculo de cada indicador para ver o que está pesando
      </p>
      <div className="grid gap-7 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <SectionToggle id="index" label="Índice de risco operacional" open={openSection === 'index'} onToggle={toggleSection} />
          {index ? (
            <>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span className="font-mono text-[58px] font-extrabold leading-none tracking-tight text-ink">{index.value}</span>
                <span className="font-mono text-[17px] text-ink-soft">/ 100</span>
              </div>
              <div className="mt-3">
                <Chip tone={index.tone} className="!min-h-7 !px-3.5 !text-[12px]">Risco {index.status}</Chip>
              </div>
              <div className="mt-5 flex h-[5px] w-full max-w-[420px] overflow-hidden rounded-full bg-surface-subtle">
                {index.weights.map((w) => (
                  <span key={w.label} style={{ width: `${w.percent}%`, background: w.varColor }} />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] text-ink-muted">
                {index.weights.map((w) => (
                  <span key={w.label} className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full" style={{ background: w.varColor }} />
                    {w.label} <b className="font-mono font-bold text-ink">{w.percent}%</b>
                  </span>
                ))}
              </div>
              {openSection === 'index' && (
                <div className="mt-4 rounded-[12px] bg-surface-subtle p-4 text-[12.5px] leading-relaxed text-ink-muted">
                  <p className="m-0">Esse número cruza até 5 sinais, cada um só entra na conta quando existe dado real pra ele:</p>
                  <ul className="m-0 mt-2 list-disc space-y-1 pl-4">
                    <li><b className="text-ink">Comportamento real</b>: alertas de velocidade e freada brusca captados por telemetria, quando o equipamento está vinculado.</li>
                    <li><b className="text-ink">Score da vistoria</b>: a média da última avaliação de cada ativo, decidida na inspeção.</li>
                    <li><b className="text-ink">Clima</b>: o risco climático agora na sua fazenda.</li>
                    <li><b className="text-ink">Selo ausente</b>: quanto da frota está sem o Selo Sompo vigente.</li>
                    <li><b className="text-ink">Alerta aberto</b>: se existe algum alerta crítico não resolvido.</li>
                  </ul>
                  <p className="m-0 mt-2">Quanto menor o número, mais tranquila está a operação hoje. Ele não substitui a nota da vistoria, só mostra o que está pesando agora.</p>
                </div>
              )}
            </>
          ) : (
            <p className="mt-4 text-[13.5px] text-ink-muted">Sem dado suficiente pra calcular ainda (nenhum perfil ou telemetria disponível no escopo atual).</p>
          )}
        </div>

        <div className="border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <SectionToggle id="seal" label="Cobertura do selo" open={openSection === 'seal'} onToggle={toggleSection} />
          <div className="relative mx-auto mt-4 h-[136px] w-[136px]">
            <svg viewBox="0 0 136 136" width="136" height="136">
              <circle cx="68" cy="68" r="52" fill="none" stroke="var(--color-surface-subtle)" strokeWidth="11" />
              {sealPercent != null && (
                <circle
                  cx="68" cy="68" r="52" fill="none" stroke={sealCoverageVar(sealPercent)} strokeWidth="11" strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringCircumference - (sealPercent / 100) * ringCircumference}
                  transform="rotate(-90 68 68)"
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="font-mono text-[27px] font-extrabold text-ink">{sealPercent ?? '—'}{sealPercent != null ? '%' : ''}</span>
              <span className="text-[9px] uppercase text-ink-soft">frota coberta</span>
            </div>
          </div>
          {telemetrySampleSize > 0 && (
            <p className="mt-3 text-center text-[11.5px] text-ink-muted">
              De <b className="font-mono font-bold text-ink">{totalKm >= 1000 ? `${(totalKm / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil km` : `${Math.round(totalKm)} km`}</b> reais monitorados
            </p>
          )}
          {openSection === 'seal' && (
            <div className="mt-4 rounded-[12px] bg-surface-subtle p-4 text-[12.5px] leading-relaxed text-ink-muted">
              <p className="m-0">O Selo Sompo documenta a manutenção do equipamento e sustenta o valor dele numa revenda. Só conta como coberto quem tem selo <b className="text-ink">ativo agora</b>, não aprovado no passado.</p>
            </div>
          )}
        </div>

        <div className="border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
          <SectionToggle id="classification" label={`Classificação (${profilesLoaded} com perfil)`} open={openSection === 'classification'} onToggle={toggleSection} />
          <div className="mt-4">
            <Donut distribution={healthDistribution} total={profilesLoaded} />
          </div>
          {openSection === 'classification' && (
            <div className="mt-4 rounded-[12px] bg-surface-subtle p-4 text-[12.5px] leading-relaxed text-ink-muted">
              <p className="m-0">Classificação decidida na última vistoria de cada ativo (Baixo/Moderado/Alto/Crítico), não um cálculo deste painel.</p>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}
