/**
 * expiring-tab.tsx — vencimentos de selo (aba "Vencimentos").
 *
 * Consome `GET /api/analytics/seals-expiring?days=N` (selos ACTIVE prestes a
 * expirar). Formata `validUntil`/`daysToExpiry`; NUNCA calcula vencimento no
 * cliente. Se o escopo do usuário não cobrir selos (o endpoint é voltado ao
 * analista), degrada para um estado "sem escopo/indisponível" — a página não
 * quebra (api-contract §10.3: sem assignment → nunca 403; mas o gate de role
 * pode vetar o RURAL_USER).
 */
import { useEffect, useState } from 'react'
import { apiClient, isApiError, type ExpiringSeal } from '../../lib/api'
import { Chip } from '../ui/Chip'
import { formatDate } from '../../lib/format'

const DEFAULT_DAYS = 30

export function ExpiringTab({ farmId }: { farmId: string }) {
  const [data, setData] = useState<ExpiringSeal[]>([])
  const [loading, setLoading] = useState(true)
  const [noScope, setNoScope] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setNoScope(false)
    setData([])
    void apiClient.analytics
      .sealsExpiring({ days: DEFAULT_DAYS, farmId })
      .then((res) => {
        if (cancelled) return
        setData(res)
      })
      .catch((err) => {
        if (cancelled) return
        if (isApiError(err) && (err.code === 'ROLE_FORBIDDEN' || err.code === 'SCOPE_FORBIDDEN' || err.code === 'UNAUTHORIZED')) {
          setNoScope(true)
        } else {
          setError(isApiError(err) ? err.message : 'Não foi possível carregar os vencimentos.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [farmId])

  if (loading) {
    return <p className="m-0 text-[15px] text-ink-muted">Carregando vencimentos…</p>
  }

  if (noScope) {
    return (
      <p className="m-0 rounded-[13px] border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center text-[14px] text-ink-muted">
        Vencimentos de selo não estão disponíveis no seu escopo de acesso.
      </p>
    )
  }

  if (error) {
    return (
      <p role="alert" className="m-0 rounded-[13px] border border-danger/25 bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger-dark">
        {error}
      </p>
    )
  }

  if (data.length === 0) {
    return (
      <p className="m-0 rounded-[13px] border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center text-[14px] text-ink-muted">
        Nenhum selo vence nos próximos {DEFAULT_DAYS} dias.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-2.5">
      {data.map((seal) => (
        <div
          key={seal.sealId}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[13px] border border-line bg-surface px-4 py-3"
        >
          <div className="flex flex-col">
            <span className="text-[15px] font-bold text-ink">
              {seal.make} {seal.model}
            </span>
            <span className="text-[12.5px] text-ink-muted">Série {seal.serialMasked}</span>
          </div>
          <div className="flex flex-col items-end gap-1">
            <span className="text-[13px] font-semibold text-ink">{formatDate(seal.validUntil)}</span>
            <Chip tone={seal.daysToExpiry <= 7 ? 'red' : 'amber'}>
              vence em {seal.daysToExpiry} dia{seal.daysToExpiry === 1 ? '' : 's'}
            </Chip>
          </div>
        </div>
      ))}
    </div>
  )
}
