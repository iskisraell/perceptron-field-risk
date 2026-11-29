import { Link } from 'react-router-dom'
import type { ExpiringSeal } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { ProducerOverviewModel } from './overview-data'

export function SealRenewalPanel({ overview }: { overview: ProducerOverviewModel }) {
  const seals = overview.expiringSeals.slice(0, 4)

  return (
    <Card className="flex h-full min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="m-0 flex items-center gap-1.5 text-[19px] font-extrabold tracking-tight text-ink">
            Selos a renovar
            <InfoTooltip text="Certificados que vencem nos próximos 90 dias." />
          </h2>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="event_upcoming" className="text-[20px]" />
        </span>
      </div>

      <div className="mt-5">
        {seals.length === 0 ? (
          <div className="rounded-[12px] bg-success-soft px-4 py-4">
            <p className="m-0 text-[14px] font-bold text-success-dark">Nenhum selo vence nos próximos 90 dias.</p>
            <p className="m-0 mt-1 text-[12px] leading-relaxed text-success-dark/80">A validade atual está fora da janela de renovação.</p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {seals.map((seal) => <SealRow key={seal.sealId} seal={seal} />)}
          </ul>
        )}
      </div>

      <p className="m-0 mt-auto border-t border-line pt-4 text-[12px] leading-relaxed text-ink-muted">
        A data é a validade do certificado vigente. Abra o ativo para planejar a próxima vistoria.
      </p>
    </Card>
  )
}

function SealRow({ seal }: { seal: ExpiringSeal }) {
  const urgent = seal.daysToExpiry <= 30
  return (
    <li>
      <Link
        to={`/equipment/${seal.equipmentId}`}
        className="group flex items-center gap-3 rounded-[12px] border border-line px-3.5 py-3 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface-subtle"
        aria-label={`Abrir ${seal.make} ${seal.model}, selo válido até ${formatDate(seal.validUntil)}`}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-subtle text-brand-dark">
          <Icon name="verified" className="text-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-extrabold text-ink">{seal.make} {seal.model}</span>
          <span className="mt-0.5 block text-[11.5px] font-semibold text-ink-muted">Válido até {formatDate(seal.validUntil)}</span>
        </span>
        <Chip tone={urgent ? 'red' : 'amber'}>{seal.daysToExpiry} dias</Chip>
        <Icon name="chevron_right" className="shrink-0 text-[17px] text-ink-soft transition group-hover:text-ink" />
      </Link>
    </li>
  )
}
