import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import type { ProducerOverviewModel } from './overview-data'

type ReadinessTone = 'success' | 'warning' | 'danger' | 'neutral'

const TONE_STYLES: Record<ReadinessTone, { icon: string; value: string; bar: string }> = {
  success: { icon: 'bg-success-soft text-success-dark', value: 'text-success-dark', bar: 'bg-success' },
  warning: { icon: 'bg-warning-soft text-warning-dark', value: 'text-warning-dark', bar: 'bg-warning' },
  danger: { icon: 'bg-danger-soft text-danger-dark', value: 'text-danger-dark', bar: 'bg-danger' },
  neutral: { icon: 'bg-surface-subtle text-ink-soft', value: 'text-ink', bar: 'bg-line-strong' },
}

export function FleetReadinessPanel({ overview, activeSeals }: { overview: ProducerOverviewModel; activeSeals: number | null }) {
  const total = overview.totalEquipment
  const profileCoverage = total > 0 ? Math.round((overview.profilesLoaded / total) * 100) : 0
  const sealCoverage = activeSeals != null && total > 0 ? Math.round((activeSeals / total) * 100) : null
  const readiness = [
    {
      icon: 'assignment',
      label: 'Perfil consolidado',
      value: `${overview.profilesLoaded} / ${total}`,
      description: total === 0 ? 'Nenhum equipamento no escopo' : profileCoverage === 100 ? 'Todos os ativos têm leitura' : `${profileCoverage}% da frota com leitura`,
      progress: total === 0 ? null : profileCoverage,
      tone: total === 0 ? 'neutral' as const : profileCoverage === 100 ? 'success' as const : 'warning' as const,
    },
    {
      icon: 'verified',
      label: 'Selo em dia',
      value: activeSeals == null ? '—' : `${activeSeals} / ${total}`,
      description: total === 0 ? 'Nenhum equipamento no escopo' : sealCoverage == null ? 'Informação indisponível' : `${sealCoverage}% da frota com selo vigente`,
      progress: total === 0 ? null : sealCoverage,
      tone: total === 0 || sealCoverage == null ? 'neutral' as const : sealCoverage === 100 ? 'success' as const : 'warning' as const,
    },
    {
      icon: 'priority_high',
      label: 'Pede decisão',
      value: overview.attentionCount,
      description: overview.attentionCount === 0 ? 'Nenhum ativo na fila prioritária' : 'ativos com um sinal para revisar',
      progress: null,
      tone: overview.attentionCount === 0 ? 'success' as const : 'danger' as const,
    },
    {
      icon: 'event_upcoming',
      label: 'Renovações próximas',
      value: overview.expiringSeals.length,
      description: overview.expiringSeals.length === 0 ? 'Nenhum selo vence em 90 dias' : 'selos vencem nos próximos 90 dias',
      progress: null,
      tone: overview.expiringSeals.length === 0 ? 'success' as const : 'warning' as const,
    },
  ]

  const nextStep = overview.attentionCount > 0
    ? 'Comece pelos ativos que pedem decisão.'
    : overview.expiringSeals.length > 0
      ? 'Revise as próximas renovações de selo.'
      : 'A frota não tem pendência prioritária aberta.'

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex min-w-0 items-start gap-2">
        <Icon name="fact_check" className="mt-0.5 text-[19px] text-brand-site" />
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Preparação da frota</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">A operação está pronta?</h2>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {readiness.map((item) => <ReadinessTile key={item.label} {...item} />)}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="min-w-0">
          <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-ink-soft">Próximo passo</span>
          <strong className="mt-1 block text-[13px] text-ink">{nextStep}</strong>
        </div>
        <Link to="/fleet" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-extrabold text-brand-dark hover:text-brand-site">
          Revisar frota <Icon name="arrow_forward" className="text-[16px]" />
        </Link>
      </div>
    </Card>
  )
}

function ReadinessTile({ icon, label, value, description, progress, tone }: { icon: string; label: string; value: number | string; description: string; progress: number | null; tone: ReadinessTone }) {
  const styles = TONE_STYLES[tone]
  return (
    <div className="rounded-[12px] border border-line bg-surface-subtle/55 p-3.5 transition-colors hover:border-line-strong">
      <div className="flex items-start gap-3">
        <span className={`grid size-8 shrink-0 place-items-center rounded-[9px] ${styles.icon}`}>
          <Icon name={icon} className="text-[17px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <span className="truncate text-[12px] font-extrabold text-ink">{label}</span>
            <strong className={`shrink-0 text-[18px] font-extrabold leading-none tabular-nums ${styles.value}`}>{value}</strong>
          </div>
          <span className="mt-1 block truncate text-[11px] font-semibold text-ink-muted">{description}</span>
        </div>
      </div>
      {progress != null && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface"><span className={`block h-full rounded-full ${styles.bar} transition-[width] duration-500`} style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} /></div>}
    </div>
  )
}
