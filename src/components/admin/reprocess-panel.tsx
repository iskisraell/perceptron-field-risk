/**
 * reprocess-panel.tsx — re-processamento de evidência FAILED (DATA_ADMIN_DEMO, spec UX §6.3).
 *
 * POST /api/admin/evidence/:id/reprocess → re-enfileira evidência FAILED para nova análise
 * no pipeline (BullMQ). Ação destrutiva com confirmação em modal; o backend registra a ação
 * no `audit_log`.
 *
 * Nota de contrato: a spec (§6.3) assume uma "lista de evidências FAILED", mas o contrato
 * (api-contract §10.5) NÃO expõe uma rota de listagem. Implementado como entrada manual do
 * ID da evidência. Em aberto: rota de listagem para evidenciar a fila (ver openQuestions).
 */

import { useState } from 'react'
import {
  apiClient,
  isApiError,
  type EvidenceStatus,
  type ReprocessResponse,
} from '../../lib/api'
import { MonoId } from './mono-id'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Input } from '../ui/Input'
import { StatusBadge, type StatusTone } from '../ui/StatusBadge'

export interface ReprocessPanelProps {
  /** Chamado após sucesso — o pai pode refrescar overview/logs. */
  onReprocessed?: (result: ReprocessResponse) => void
}

const EVIDENCE_STATUS_META: Record<EvidenceStatus, { label: string; tone: StatusTone }> = {
  QUEUED: { label: 'Na fila', tone: 'neutral' },
  ANALYZING: { label: 'Analisando', tone: 'warn' },
  DONE: { label: 'Concluída', tone: 'ok' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  NEEDS_REVIEW: { label: 'Em revisão', tone: 'warn' },
}

export function ReprocessPanel({ onReprocessed }: ReprocessPanelProps) {
  const [evidenceId, setEvidenceId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ReprocessResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const idValid = evidenceId.trim().length > 0

  async function submit() {
    const id = evidenceId.trim()
    if (!id) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await apiClient.admin.reprocessEvidence(id)
      setResult(res)
      setConfirmOpen(false)
      onReprocessed?.(res)
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Não foi possível reprocessar a evidência.')
    } finally {
      setSubmitting(false)
    }
  }

  const resultMeta = result ? EVIDENCE_STATUS_META[result.status] : null

  return (
    <Card className="flex flex-col gap-3.5 p-4">
      <p className="m-0 text-sm text-ink">
        Re-enfileira uma evidência com status <strong>FAILED</strong> para nova análise pelo
        pipeline. A ação fica registrada no log de auditoria.
      </p>

      {error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[280px] flex-1">
          <FieldLabel label="ID da evidência">
            <Input
              placeholder="uuid da evidência…"
              value={evidenceId}
              onChange={(e) => {
                setEvidenceId(e.target.value)
                setResult(null)
                setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && idValid) setConfirmOpen(true)
              }}
              aria-label="ID da evidência para reprocessar"
            />
          </FieldLabel>
        </div>
        <Button
          type="button"
          variant="ghost"
          disabled={!idValid || submitting}
          onClick={() => setConfirmOpen(true)}
        >
          {submitting ? 'Reprocessando…' : 'Reprocessar'}
        </Button>
      </div>

      {result && resultMeta && (
        <p className="m-0 rounded-[10px] border-l-[3px] border-l-success bg-canvas px-3 py-2.5 text-[13.5px] text-ink">
          Evidência <MonoId value={result.id} maxWidth={200} /> re-enfileirada para nova análise.
          Novo status: <StatusBadge tone={resultMeta.tone} label={resultMeta.label} />
        </p>
      )}

      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setConfirmOpen(false)}
        >
          <Card
            className="w-full max-w-md p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reprocess-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="reprocess-confirm-title" className="m-0 text-lg font-bold text-ink">
              Reprocessar evidência?
            </h2>
            <p className="mt-2 text-sm text-ink-muted">
              A evidência <strong className="text-ink">{evidenceId.trim()}</strong> será
              re-enfileirada para nova análise pelo pipeline. A ação é auditada.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirmOpen(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="button" onClick={() => void submit()} disabled={submitting}>
                {submitting ? 'Reprocessando…' : 'Confirmar'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </Card>
  )
}
