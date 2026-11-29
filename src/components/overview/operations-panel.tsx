import type { Operation } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import type { ProducerOverviewModel } from './overview-data'

export function OperationsPanel({ overview }: { overview: ProducerOverviewModel }) {
  const { activeOperations, recentOperation } = overview

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Campo agora</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">O que está em campo</h2>
          <p className="m-0 mt-1 text-[13px] leading-relaxed text-ink-muted">Operações ativas e pausadas neste momento.</p>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-success-soft text-success-dark">
          <Icon name="agriculture" className="text-[20px]" />
        </span>
      </div>

      <div className="mt-5">
        {activeOperations.length === 0 ? (
          <div className="rounded-[12px] bg-surface-subtle px-4 py-4">
            <p className="m-0 text-[14px] font-bold text-ink">Nenhuma operação em andamento.</p>
            <p className="m-0 mt-1 text-[12px] leading-relaxed text-ink-muted">Quando uma operação começar, o equipamento aparecerá aqui.</p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {activeOperations.slice(0, 4).map((operation) => <OperationRow key={operation.id} operation={operation} />)}
          </ul>
        )}
      </div>

      {recentOperation && (
        <div className="mt-5 flex items-start gap-3 border-t border-line pt-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-soft">
            <Icon name="history" className="text-[17px]" />
          </span>
          <p className="m-0 min-w-0 text-[12px] leading-relaxed text-ink-muted">
            Última operação: <strong className="font-extrabold text-ink">{recentOperation.equipment ? `${recentOperation.equipment.make} ${recentOperation.equipment.model}` : 'equipamento'}</strong>{' '}
            {recentOperation.finishedAt ? `em ${formatDateTime(recentOperation.finishedAt)}` : 'em andamento'}.
          </p>
        </div>
      )}
    </Card>
  )
}

function OperationRow({ operation }: { operation: Operation }) {
  const isPaused = operation.status === 'PAUSED'
  return (
    <li className="flex items-center gap-3 rounded-[12px] border border-line px-3.5 py-3">
      <span className={`relative grid size-9 shrink-0 place-items-center rounded-[10px] ${isPaused ? 'bg-warning-soft text-warning-dark' : 'bg-success-soft text-success-dark'}`}>
        {!isPaused && <span aria-hidden="true" className="overview-live-dot absolute right-1.5 top-1.5 size-1.5 rounded-full bg-success" />}
        <Icon name={isPaused ? 'pause' : 'play_arrow'} className="text-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-extrabold text-ink">{operation.equipment ? `${operation.equipment.make} ${operation.equipment.model}` : 'Equipamento'}</span>
        <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-muted">{operation.farmName ?? 'Fazenda'}{operation.startedAt ? ` · desde ${formatDateTime(operation.startedAt)}` : ''}</span>
      </span>
      <Chip tone={isPaused ? 'amber' : 'green'}>{isPaused ? 'Pausada' : 'Ativa'}</Chip>
    </li>
  )
}
