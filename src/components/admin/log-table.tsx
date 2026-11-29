/**
 * log-table.tsx — tabela de auditoria do console técnico (DATA_ADMIN_DEMO, spec UX §6.2).
 *
 * Consome os dados de `GET /api/admin/logs` já buscados pelo Admin.tsx (componente de
 * apresentação). Filtra por `entityType`, `entityId`, `actorId` e `action`, e pagina.
 *
 * O frontend é consumidor fiel: `requestId`, `actorId`, `action`, `entityType` e
 * `entityId` são campos do contrato (api-contract §10.5). A UI apenas exibe e copia.
 * Os IDs técnicos não viram link de navegação (o console não tem rota de detalhe própria).
 */

import { useEffect, useState } from 'react'
import type { AdminLogEntry } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { MonoId } from './mono-id'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Input } from '../ui/Input'

export interface LogFilters {
  entityType: string
  entityId: string
  actorId: string
  action: string
}

export interface LogTableProps {
  logs: AdminLogEntry[]
  loading: boolean
  error: string | null
  filters: LogFilters
  total: number
  page: number
  totalPages: number
  hasMore: boolean
  onApplyFilters: (filters: LogFilters) => void
  onClearFilters: () => void
  onPrevPage: () => void
  onNextPage: () => void
}

const EMPTY_FILTERS: LogFilters = { entityType: '', entityId: '', actorId: '', action: '' }

const FILTER_FIELDS: Array<{ key: keyof LogFilters; label: string; placeholder: string }> = [
  { key: 'entityType', label: 'Tipo de entidade', placeholder: 'INSPECTION, EVIDENCE, SEAL…' },
  { key: 'entityId', label: 'ID da entidade', placeholder: 'uuid…' },
  { key: 'actorId', label: 'Ator', placeholder: 'user_…' },
  { key: 'action', label: 'Ação', placeholder: 'ex.: INSPECTION_SUBMITTED' },
]

const TH_CLS =
  'whitespace-nowrap border-b border-line bg-surface-subtle px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-muted'
const TD_CLS = 'border-b border-line px-3 py-2 align-top text-[13px] text-ink'
const TD_DATE_CLS = 'whitespace-nowrap border-b border-line px-3 py-2 align-top text-[12.5px] text-ink-muted'

export function LogTable({
  logs,
  loading,
  error,
  filters,
  total,
  page,
  totalPages,
  hasMore,
  onApplyFilters,
  onClearFilters,
  onPrevPage,
  onNextPage,
}: LogTableProps) {
  const [draft, setDraft] = useState<LogFilters>(filters)

  // Sincroniza o rascunho quando os filtros comitados mudam (aplicar/limpar vêm do pai).
  useEffect(() => {
    setDraft(filters)
  }, [filters])

  const hasFilters = Object.values(filters).some((v) => v.trim() !== '')

  function update(key: keyof LogFilters, value: string) {
    setDraft((d) => ({ ...d, [key]: value }))
  }

  function apply() {
    onApplyFilters({ ...draft })
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end gap-2.5">
        {FILTER_FIELDS.map(({ key, label, placeholder }) => (
          <div key={key} className="min-w-[160px] flex-1">
            <FieldLabel label={label}>
              <Input
                placeholder={placeholder}
                value={draft[key]}
                onChange={(e) => update(key, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') apply()
                }}
                aria-label={label}
              />
            </FieldLabel>
          </div>
        ))}
        <Button type="button" variant="ghost" onClick={apply}>
          Filtrar
        </Button>
        {hasFilters && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(EMPTY_FILTERS)
              onClearFilters()
            }}
          >
            Limpar
          </Button>
        )}
      </div>

      {error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      {loading && logs.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">Carregando logs…</p>
      ) : logs.length === 0 ? (
        <Card className="p-6 text-center text-ink-muted">
          <p className="m-0">
            {hasFilters
              ? 'Nenhum log corresponde aos filtros.'
              : 'Nenhum log de auditoria registrado ainda.'}
          </p>
        </Card>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={TH_CLS}>Ocorrência</th>
                <th className={TH_CLS}>Ator</th>
                <th className={TH_CLS}>Ação</th>
                <th className={TH_CLS}>Entidade</th>
                <th className={TH_CLS}>Request</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((entry) => (
                <tr key={entry.id} className="transition hover:bg-surface-subtle">
                  <td className={TD_DATE_CLS}>{formatDateTime(entry.occurredAt)}</td>
                  <td className={TD_CLS}>
                    {entry.actorId ? (
                      <MonoId value={entry.actorId} maxWidth={180} />
                    ) : (
                      <span className="text-ink-muted">·</span>
                    )}
                  </td>
                  <td className={TD_CLS}>
                    <span className="inline-block whitespace-nowrap rounded-[6px] border border-line px-2 py-0.5 text-[11.5px] font-bold uppercase tracking-[0.04em] text-ink">
                      {entry.action}
                    </span>
                  </td>
                  <td className={TD_CLS}>
                    {entry.entityType || entry.entityId ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {entry.entityType && (
                          <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-ink-muted">
                            {entry.entityType}
                          </span>
                        )}
                        {entry.entityId && <MonoId value={entry.entityId} maxWidth={180} />}
                      </span>
                    ) : (
                      <span className="text-ink-muted">·</span>
                    )}
                  </td>
                  <td className={TD_CLS}>
                    {entry.requestId ? (
                      <MonoId value={entry.requestId} maxWidth={180} />
                    ) : (
                      <span className="text-ink-muted">·</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {loading && logs.length > 0 && <p className="m-0 text-sm text-ink-muted">Atualizando…</p>}

      {!loading && logs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="ghost" disabled={page <= 1} onClick={onPrevPage}>
            Anterior
          </Button>
          <span className="text-sm text-ink-muted">
            Página {page} de {totalPages} · {total} registros
          </span>
          <Button type="button" variant="ghost" disabled={!hasMore} onClick={onNextPage}>
            Próxima
          </Button>
        </div>
      )}
    </div>
  )
}
