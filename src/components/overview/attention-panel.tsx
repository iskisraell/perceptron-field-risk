import { Link } from 'react-router-dom'
import { formatScore } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { OverviewTone, ProducerOverviewModel } from './overview-data'

const CHIP_TONE: Record<OverviewTone, ChipTone> = {
  red: 'red',
  amber: 'amber',
  green: 'green',
  neutral: 'neutral',
}

const TONE_BAR: Record<OverviewTone, string> = {
  red: 'var(--color-danger)',
  amber: 'var(--color-warning-dark)',
  green: 'var(--color-success-dark)',
  neutral: 'var(--color-line-strong)',
}

const TONE_ORDER: OverviewTone[] = ['red', 'amber', 'neutral']
const TONE_LABEL: Record<OverviewTone, string> = { red: 'Urgente', amber: 'Atenção', green: 'Ok', neutral: 'Acompanhar' }

export function AttentionPanel({ overview }: { overview: ProducerOverviewModel }) {
  const top = overview.attention[0] ?? null
  const byTone = new Map<OverviewTone, number>()
  for (const item of overview.attention) byTone.set(item.tone, (byTone.get(item.tone) ?? 0) + 1)
  const total = overview.attention.length

  return (
    <Card className="flex h-full min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="m-0 flex items-center gap-1.5 text-[19px] font-extrabold tracking-tight text-ink">
            O que pede ação
            <InfoTooltip text="Cruza alerta aberto, selo vencendo e score da última vistoria — o sinal mais crítico decide a prioridade de cada ativo aqui." />
          </h2>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-danger-soft text-danger-dark">
          <Icon name="priority_high" className="text-[20px]" />
        </span>
      </div>

      {total === 0 ? (
        <div className="mt-5 rounded-[12px] bg-success-soft px-4 py-4">
          <p className="m-0 text-[14px] font-bold text-success-dark">Nenhum ativo pede atenção prioritária.</p>
        </div>
      ) : (
        <>
          <div className="mt-5">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-subtle">
              {TONE_ORDER.filter((tone) => (byTone.get(tone) ?? 0) > 0).map((tone) => (
                <span key={tone} style={{ width: `${((byTone.get(tone) ?? 0) / total) * 100}%`, backgroundColor: TONE_BAR[tone] }} />
              ))}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {TONE_ORDER.filter((tone) => (byTone.get(tone) ?? 0) > 0).map((tone) => (
                <span key={tone} className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-ink-muted">
                  <span className="size-2 rounded-full" style={{ backgroundColor: TONE_BAR[tone] }} />
                  {byTone.get(tone)} {TONE_LABEL[tone].toLowerCase()}
                </span>
              ))}
            </div>
          </div>

          {top && (
            <Link
              to={`/equipment/${top.equipmentId}`}
              className="group mt-4 flex items-center gap-3 rounded-[12px] border border-line bg-surface px-3.5 py-3 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface-subtle"
              aria-label={`Abrir ${top.title}`}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-subtle text-[14px] font-extrabold" style={{ color: top.score == null ? 'var(--color-ink-soft)' : undefined }}>
                {top.score == null ? '—' : formatScore(top.score)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-extrabold text-ink">{top.title}</span>
                <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-muted">{top.subtitle}</span>
              </span>
              <Chip tone={CHIP_TONE[top.tone]} className="hidden sm:inline-flex">{TONE_LABEL[top.tone]}</Chip>
              <Icon name="chevron_right" className="shrink-0 text-[17px] text-ink-soft transition group-hover:text-ink" />
            </Link>
          )}
        </>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-4">
        <span className="text-[12px] font-semibold text-ink-muted">{total} {total === 1 ? 'ativo pede ação' : 'ativos pedem ação'}</span>
        <Button to="/fleet" variant="outline" size="sm">Ver frota</Button>
      </div>
    </Card>
  )
}
