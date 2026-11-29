/**
 * role-requests-section.tsx — fila de pedidos de papel do onboarding (ADR-0006).
 *
 * O produtor rural é autosserviço; os demais perfis pedem acesso e esperam.
 * A aprovação escreve `public_metadata.role` no Clerk pelo backend (server-side);
 * a UI só dispara a decisão auditada.
 */
import { useCallback, useEffect, useState } from 'react'

import { apiClient, isApiError, type AdminRoleRequestItem } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Input } from '../ui/Input'

const ROLE_LABEL: Record<string, string> = {
  FIELD_OPERATOR: 'Operador de campo',
  SOMPO_REVIEWER: 'Analista Sompo',
  DATA_ADMIN_DEMO: 'Console interno',
}

export function RoleRequestsSection({
  refreshToken,
  onDecided,
}: {
  refreshToken: number
  onDecided: () => void
}) {
  const [rows, setRows] = useState<AdminRoleRequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actingId, setActingId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  const [banner, setBanner] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const page = await apiClient.admin.listRoleRequests({ status: 'PENDING', pageSize: 50 })
      setRows(page.data)
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Não foi possível carregar os pedidos de papel.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshToken])

  async function decide(row: AdminRoleRequestItem, decision: 'APPROVE' | 'REJECT', note?: string) {
    setActingId(row.id)
    setError(null)
    setBanner(null)
    try {
      await apiClient.admin.decideRoleRequest(row.id, { decision, note: note?.trim() || undefined })
      setBanner(
        decision === 'APPROVE'
          ? `Acesso de ${row.userName} aprovado como ${ROLE_LABEL[row.requestedRole] ?? row.requestedRole}.`
          : `Pedido de ${row.userName} rejeitado.`,
      )
      setRejectingId(null)
      setRejectNote('')
      await load()
      onDecided()
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Não foi possível concluir a decisão.')
    } finally {
      setActingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {banner && (
        <p role="status" className="m-0 rounded-[10px] border border-success bg-success-soft px-3.5 py-3 text-[13.5px] text-success-dark">
          {banner}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark">
          {error}
        </p>
      )}

      {loading ? (
        <p className="m-0 text-[14px] text-ink-muted">Carregando pedidos…</p>
      ) : rows.length === 0 ? (
        <p className="m-0 text-[14px] text-ink-muted">Nenhum pedido de acesso aguardando aprovação.</p>
      ) : (
        rows.map((row) => (
          <Card key={row.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[14.5px] font-extrabold text-ink">{row.userName}</strong>
                  <Chip tone="brand">{ROLE_LABEL[row.requestedRole] ?? row.requestedRole}</Chip>
                </div>
                <p className="m-0 mt-0.5 text-[13px] text-ink-muted">{row.userEmail ?? 'Sem e-mail cadastrado'}</p>
                <p className="m-0 mt-0.5 text-[12.5px] text-ink-soft">
                  Pedido em {formatDateTime(row.requestedAt)}
                  {row.note ? ` · “${row.note}”` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={actingId === row.id}
                  onClick={() => void decide(row, 'APPROVE')}
                >
                  {actingId === row.id ? 'Processando…' : 'Aprovar'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={actingId === row.id}
                  onClick={() => {
                    setRejectingId(rejectingId === row.id ? null : row.id)
                    setRejectNote('')
                  }}
                >
                  Rejeitar
                </Button>
              </div>
            </div>

            {rejectingId === row.id && (
              <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center">
                <Input
                  value={rejectNote}
                  maxLength={500}
                  placeholder="Motivo da rejeição (opcional)"
                  onChange={(event) => setRejectNote(event.target.value)}
                />
                <Button
                  size="sm"
                  variant="danger"
                  disabled={actingId === row.id}
                  onClick={() => void decide(row, 'REJECT', rejectNote)}
                >
                  Confirmar rejeição
                </Button>
              </div>
            )}
          </Card>
        ))
      )}
    </div>
  )
}
