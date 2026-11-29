/**
 * farm-card.tsx — resumo executivo de uma fazenda na página `/farms`.
 *
 * Só formata fatos já agregados por `buildFarmOverviews` (contagens, médias
 * de `assetScore` já vindo da API, status de cerca). Nenhum score ou
 * classificação é decidido aqui.
 */
import { classificationColor, formatScore } from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import type { FarmOverview } from './farms-data'

export function FarmCard({
  item,
  hasGeofence,
  onOpen,
}: {
  item: FarmOverview
  hasGeofence: boolean | null
  onOpen: (farmId: string) => void
}) {
  const { farm, overview, activeSeals, inFieldCount, inTransitCount } = item
  const totalDist = overview.healthDistribution.reduce((acc, d) => acc + d.count, 0)
  const safe = hasGeofence === true && !overview.openAlerts.some((alert) => alert.type === 'GEOFENCE')

  return (
    <Card
      hover
      className="flex min-w-0 cursor-pointer flex-col gap-4 p-5"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(farm.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onOpen(farm.id)
      }}
      aria-label={`Abrir ${farm.name}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 truncate text-[17px] font-extrabold text-ink">{farm.name}</h3>
          <p className="m-0 mt-0.5 truncate text-[12.5px] font-semibold text-ink-muted">
            {farm.city} · {farm.uf}
          </p>
        </div>
        <Chip tone={hasGeofence == null ? 'neutral' : hasGeofence === false ? 'amber' : safe ? 'green' : 'red'} className="shrink-0">
          <Icon name="fence" className="text-[13px]" />
          {hasGeofence == null ? '—' : hasGeofence === false ? 'Sem cerca' : safe ? 'Ativa e segura' : 'Equipamento fora'}
        </Chip>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <MiniStat label="Equip." value={overview.totalEquipment} />
        <MiniStat label="Selos" value={activeSeals} tone="text-success-dark" />
        <MiniStat label="Pendência" value={overview.attentionCount} tone={overview.attentionCount > 0 ? 'text-danger-dark' : 'text-ink'} />
        <MiniStat label="Risco médio" value={overview.healthAverage ?? '—'} tone="text-warning-dark" />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-soft">
          <span>Distribuição de risco</span>
          <span>{totalDist} {totalDist === 1 ? 'ativo' : 'ativos'}</span>
        </div>
        {totalDist === 0 ? (
          <div className="h-2 w-full rounded-full bg-surface-subtle" />
        ) : (
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
            {overview.healthDistribution
              .filter((d) => d.count > 0)
              .map((d) => (
                <span
                  key={d.classification}
                  style={{ width: `${(d.count / totalDist) * 100}%`, backgroundColor: classificationColor(d.classification) }}
                  title={`${d.classification}: ${d.count}`}
                />
              ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3.5">
        <div className="flex items-center gap-3 text-[12px] font-bold text-ink-muted">
          <span className="inline-flex items-center gap-1"><Icon name="agriculture" className="text-[15px] text-brand-site" /> {inFieldCount} campo</span>
          <span className="inline-flex items-center gap-1"><Icon name="local_shipping" className="text-[15px] text-brand-site" /> {inTransitCount} trânsito</span>
        </div>
        <span className="inline-flex items-center gap-1 text-[12px] font-extrabold text-brand-dark">
          Ver frota <Icon name="arrow_forward" className="text-[14px]" />
        </span>
      </div>
    </Card>
  )
}

function MiniStat({ label, value, tone = 'text-ink' }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="rounded-[10px] bg-surface-subtle/60 px-2.5 py-2 text-center">
      <div className={`text-[17px] font-extrabold leading-none tabular-nums ${tone}`}>
        {typeof value === 'number' ? formatScore(value) : value}
      </div>
      <div className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.06em] text-ink-soft">{label}</div>
    </div>
  )
}
