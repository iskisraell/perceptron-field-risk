/**
 * seals-section.tsx — gestão de selos no console (DATA_ADMIN_DEMO, Fase 2).
 *
 * Consome:
 * - GET  /api/admin/seals?status=ACTIVE   → selos vigentes com equipamento (make/model).
 * - POST /api/seals/:id/revoke            → revoga com motivo OBRIGATÓRIO (`{ reason }`).
 *
 * O frontend é consumidor fiel: envia exatamente o campo do contrato (`reason`) e nunca
 * monta `revokedBy` (vem do auth). A revogação é auditada no backend. Após o sucesso a
 * lista de ativos é recarregada e o selo some dela.
 */

import { useEffect, useState } from 'react'
import { apiClient, isApiError, type AdminSealListItem } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { SEALS } from '../../lib/copy'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { SealStatusBadge } from '../ui/StatusBadge'

const TH_CLS =
  'whitespace-nowrap border-b border-line bg-surface-subtle px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-muted'
const TD_CLS = 'border-b border-line px-3 py-2 align-top text-[13px] text-ink'
const TD_DATE_CLS = 'whitespace-nowrap border-b border-line px-3 py-2 align-top text-[12.5px] text-ink-muted'

const DANGER_SM_BTN_CLS =
  'inline-flex min-h-9 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-danger bg-transparent px-4 text-[13.5px] font-bold text-danger transition-all duration-200 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50'
const DANGER_BTN_CLS =
  'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-danger bg-transparent px-6 text-[15px] font-bold text-danger transition-all duration-200 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50'

export interface SealsSectionProps {
  /** Chamado após revogar — o pai pode refrescar overview/logs. */
  onRevoked?: () => void
}

export function SealsSection({ onRevoked }: SealsSectionProps) {
  const [seals, setSeals] = useState<AdminSealListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)

  // Modal de revogação.
  const [target, setTarget] = useState<AdminSealListItem | null>(null)
  const [reason, setReason] = useState('')
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const res = await apiClient.admin.listSeals({ status: 'ACTIVE', pageSize: 100 })
        if (!cancelled) setSeals(res.data)
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Não foi possível carregar os selos.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  function reload() {
    setLoading(true)
    setError(null)
    void apiClient.admin
      .listSeals({ status: 'ACTIVE', pageSize: 100 })
      .then((res) => setSeals(res.data))
      .catch((err) => setError(isApiError(err) ? err.message : 'Não foi possível carregar os selos.'))
      .finally(() => setLoading(false))
  }

  function openRevoke(seal: AdminSealListItem) {
    setBanner(null)
    setTarget(seal)
    setReason('')
    setRevokeError(null)
  }

  async function confirmRevoke() {
    if (!target) return
    if (!reason.trim()) {
      setRevokeError(SEALS.motivoObrigatorio)
      return
    }
    setRevoking(true)
    setRevokeError(null)
    try {
      await apiClient.seals.revoke(target.id, { reason: reason.trim() })
      setTarget(null)
      setBanner(SEALS.sucesso)
      reload()
      onRevoked?.()
    } catch (err) {
      setRevokeError(isApiError(err) ? err.message : 'Não foi possível revogar o selo.')
    } finally {
      setRevoking(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3.5 p-4">
      <p className="m-0 text-sm text-ink">{SEALS.desc}</p>

      {banner && (
        <p
          className="m-0 rounded-[10px] border border-success bg-success-soft px-3.5 py-3 text-[13.5px] text-success-dark"
          role="status"
        >
          {banner}
        </p>
      )}

      {error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      {loading ? (
        <p className="m-0 text-[13.5px] text-ink-muted">{SEALS.loading}</p>
      ) : seals.length === 0 ? (
        <p className="m-0 text-[13.5px] text-ink-muted">{SEALS.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={TH_CLS}>{SEALS.tableEquipamento}</th>
                <th className={TH_CLS}>{SEALS.tableStatus}</th>
                <th className={TH_CLS}>{SEALS.tableValidoAte}</th>
                <th className={TH_CLS}>{SEALS.tableAcoes}</th>
              </tr>
            </thead>
            <tbody>
              {seals.map((seal) => (
                <tr key={seal.id}>
                  <td className={TD_CLS}>
                    <span className="font-bold">
                      {seal.equipment.make} {seal.equipment.model}
                    </span>
                    <span className="block text-[12.5px] text-ink-muted">{seal.equipment.serialMasked}</span>
                  </td>
                  <td className={TD_CLS}>
                    <SealStatusBadge status={seal.status} />
                  </td>
                  <td className={TD_DATE_CLS}>
                    {seal.validUntil ? formatDate(seal.validUntil) : '·'}
                  </td>
                  <td className={TD_CLS}>
                    <button
                      type="button"
                      className={DANGER_SM_BTN_CLS}
                      onClick={() => openRevoke(seal)}
                      disabled={revoking}
                    >
                      {SEALS.revogar}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {target && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => {
            if (!revoking) setTarget(null)
          }}
        >
          <Card
            className="w-full max-w-md p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="seal-revoke-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="seal-revoke-title" className="m-0 text-lg font-bold text-ink">
              {SEALS.modalTitle}
            </h2>
            <p className="mt-2 text-sm text-ink-muted">
              {SEALS.modalDesc}
              <strong className="mt-2 block text-ink">
                {target.equipment.make} {target.equipment.model} · {target.equipment.serialMasked}
              </strong>
            </p>

            <label className="mt-4 flex flex-col gap-1.5">
              <span className="text-[12.5px] font-bold text-ink-muted">{SEALS.motivoLabel}</span>
              <textarea
                className="min-h-[96px] w-full resize-y rounded-[10px] border border-line-strong bg-surface px-3.5 py-3 text-[15px] text-ink placeholder:text-ink-soft transition focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand-soft"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                  setRevokeError(null)
                }}
                placeholder={SEALS.motivoPlaceholder}
                rows={4}
                autoFocus
                aria-label={SEALS.motivoLabel}
              />
            </label>

            {revokeError && (
              <p
                className="m-0 mt-3 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
                role="alert"
              >
                {revokeError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setTarget(null)}
                disabled={revoking}
              >
                {SEALS.cancelar}
              </Button>
              <button
                type="button"
                className={DANGER_BTN_CLS}
                onClick={() => void confirmRevoke()}
                disabled={revoking}
              >
                {revoking ? SEALS.revogando : SEALS.confirmar}
              </button>
            </div>
          </Card>
        </div>
      )}
    </Card>
  )
}
