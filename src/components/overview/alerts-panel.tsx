import { Link } from 'react-router-dom'
import type { AlertSeverity, AlertType, OperationalAlert } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { ProducerOverviewModel } from './overview-data'

export const TYPE_LABEL: Record<AlertType, string> = {
  TELEMETRY: 'Telemetria',
  CLIMATE: 'Clima',
  HYDRIC: 'Hídrico',
  GEOFENCE: 'Cerca operacional',
  SYSTEM: 'Sistema',
}

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  INFO: 'Informativo',
  WARNING: 'Atenção',
  CRITICAL: 'Crítico',
}

export const SEVERITY_TONE: Record<AlertSeverity, ChipTone> = {
  INFO: 'neutral',
  WARNING: 'amber',
  CRITICAL: 'red',
}

export function AlertsPanel({ overview }: { overview: ProducerOverviewModel }) {
  const alerts = overview.openAlerts.slice(0, 5)

  return (
    <Card className="flex h-full min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="m-0 flex items-center gap-1.5 text-[19px] font-extrabold tracking-tight text-ink">
            Alertas de campo
            <InfoTooltip text="Alertas que pedem acompanhamento." />
          </h2>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-danger-soft text-danger-dark">
          <Icon name="notifications_active" className={`text-[20px] ${overview.openAlerts.some((alert) => alert.severity === 'CRITICAL') ? 'overview-alert-pulse' : ''}`} />
        </span>
      </div>

      <div className="mt-5">
        {alerts.length === 0 ? (
          <div className="rounded-[12px] bg-success-soft px-4 py-4">
            <p className="m-0 text-[14px] font-bold text-success-dark">Nenhum alerta operacional aberto.</p>
            <p className="m-0 mt-1 text-[12px] leading-relaxed text-success-dark/80">A operação não tem sinal pendente neste momento.</p>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {alerts.map((alert) => <AlertRow key={alert.id} alert={alert} />)}
          </ul>
        )}
      </div>

      {overview.openAlerts.length > alerts.length && (
        <p className="m-0 mt-auto border-t border-line pt-4 text-[12px] font-semibold text-ink-muted">Mostrando os {alerts.length} alertas mais recentes.</p>
      )}
    </Card>
  )
}

function AlertRow({ alert }: { alert: OperationalAlert }) {
  const content = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-subtle text-warning-dark">
        <Icon name={alert.severity === 'CRITICAL' ? 'error' : 'warning'} className="text-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-extrabold text-ink">{alert.title}</span>
        <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-ink-muted">{TYPE_LABEL[alert.type]} · {formatDateTime(alert.occurredAt)}</span>
        {(alert.action ?? alert.detail) && <span className="mt-1 block truncate text-[12px] leading-snug text-ink-muted">{alert.action ?? alert.detail}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <Chip tone={SEVERITY_TONE[alert.severity]}>{SEVERITY_LABEL[alert.severity]}</Chip>
        {alert.equipmentId && <Icon name="chevron_right" className="text-[17px] text-ink-soft" />}
      </span>
    </>
  )

  return (
    <li>
      {alert.equipmentId ? (
        <Link to={`/equipment/${alert.equipmentId}`} className="flex items-center gap-3 rounded-[12px] border border-line px-3.5 py-3 transition hover:-translate-y-px hover:border-line-strong hover:bg-surface-subtle" aria-label={`Abrir alerta: ${alert.title}`}>
          {content}
        </Link>
      ) : (
        <div className="flex items-center gap-3 rounded-[12px] border border-line px-3.5 py-3">{content}</div>
      )}
    </li>
  )
}
