/**
 * decision-panel.tsx — decisão do SOMPO_REVIEWER (spec UX §5.3).
 *
 * Apenas 3 opções do enum do contrato (APPROVED_SEAL | REJECTED |
 * RE_INSPECTION_REQUESTED). A decisão é VINCULADA à identidade autenticada
 * (`reviewerId` vem do auth no backend — o frontend NUNCA envia reviewer).
 *
 * Regras de contrato:
 * - APPROVED_SEAL → exige seleção das evidências revisadas (`evidenceReviewed`);
 *   emite o Selo na mesma transação (backend).
 * - REJECTED / RE_INSPECTION_REQUESTED → `comments` obrigatório (motivo auditável;
 *   reconciliação com `override_reason` é questão aberta §10 — o contrato usa `comments`).
 * - Confirmação explícita em modal (destrutiva p/ REJECTED / RE_INSPECTION_REQUESTED).
 * - Idempotente por `Idempotency-Key`; a mesma chave é reusada em retries com o
 *   mesmo corpo; corpo diferente → chave nova.
 */

import { useEffect, useRef, useState } from 'react'
import {
  apiClient,
  isApiError,
  type EvidenceAsset,
  type Inspection,
  type ReviewerDecisionRequest,
  type ReviewerDecisionResponse,
  type ReviewerDecisionType,
} from '../../lib/api'
import { uuidv7 } from '../../lib/offline/uuidv7'
import { Button } from '../ui/Button'

type OptionTone = 'ok' | 'warn' | 'danger'

const DECISION_OPTIONS: Array<{
  value: ReviewerDecisionType
  label: string
  description: string
  tone: OptionTone
}> = [
  {
    value: 'APPROVED_SEAL',
    label: 'Aprovar',
    description: 'Aprova a vistoria e emite o Selo Sompo (CPC) na mesma transação.',
    tone: 'ok',
  },
  {
    value: 'RE_INSPECTION_REQUESTED',
    label: 'Pedir nova vistoria',
    description: 'O especialista solicita uma nova vistoria ao operador. Exige o motivo.',
    tone: 'warn',
  },
  {
    value: 'REJECTED',
    label: 'Recusar',
    description: 'A vistoria não é aprovada. Exige o motivo (auditável).',
    tone: 'danger',
  },
]

const OPTION_TONE: Record<OptionTone, string> = {
  ok: 'border-success bg-success-soft',
  warn: 'border-warning bg-warning-soft',
  danger: 'border-danger bg-danger-soft',
}

const SLOT_LABEL: Record<EvidenceAsset['slot'], string> = {
  FRONT_VIEW: 'Foto frontal',
  LATERAL_VIEW: 'Foto lateral',
  SERIAL_PLATE: 'Placa do serial',
}

export interface DecisionPanelProps {
  inspection: Inspection
  evidence: EvidenceAsset[]
  /** Chamado com a decisão registrada (201/200). O pai remove o item da fila. */
  onDecided: (result: ReviewerDecisionResponse) => void
}

export function DecisionPanel({ inspection, evidence, onDecided }: DecisionPanelProps) {
  const [decision, setDecision] = useState<ReviewerDecisionType | null>(null)
  const [comments, setComments] = useState('')
  const [selectedEvidence, setSelectedEvidence] = useState<string[]>([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const idemRef = useRef<{ key: string; hash: string } | null>(null)

  // Reinicia o painel quando a inspeção alvo muda.
  useEffect(() => {
    setDecision(null)
    setComments('')
    setSelectedEvidence([])
    setConfirmOpen(false)
    setSubmitError(null)
    idemRef.current = null
  }, [inspection.id])

  const requiresComments = decision === 'REJECTED' || decision === 'RE_INSPECTION_REQUESTED'
  const commentsValid = !requiresComments || comments.trim().length > 0
  const evidenceValid = decision !== 'APPROVED_SEAL' || selectedEvidence.length > 0
  const canSubmit = decision != null && commentsValid && evidenceValid && !submitting

  const selectedOption = DECISION_OPTIONS.find((o) => o.value === decision)

  function toggleEvidence(id: string) {
    setSubmitError(null)
    setSelectedEvidence((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function bodyHash(body: ReviewerDecisionRequest): string {
    return JSON.stringify([
      body.inspectionId,
      body.decision,
      body.comments ?? '',
      (body.evidenceReviewed ?? []).slice().sort(),
    ])
  }

  async function submitDecision() {
    if (!decision) return
    const body: ReviewerDecisionRequest = {
      inspectionId: inspection.id,
      decision,
      comments: comments.trim() || undefined,
      evidenceReviewed: decision === 'APPROVED_SEAL' && selectedEvidence.length > 0 ? selectedEvidence : undefined,
    }
    const hash = bodyHash(body)
    const key = idemRef.current && idemRef.current.hash === hash ? idemRef.current.key : uuidv7()
    idemRef.current = { key, hash }

    setSubmitting(true)
    setSubmitError(null)
    try {
      const result = await apiClient.reviewer.decide(body, key)
      setConfirmOpen(false)
      onDecided(result)
    } catch (err) {
      const message = isApiError(err)
        ? err.message
        : 'Não foi possível registrar a decisão. Tente novamente.'
      setSubmitError(message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="m-0 text-xl font-extrabold text-ink">Decisão da revisão</h2>
      <p className="m-0 text-sm text-ink-muted">
        A decisão é auditável e fica vinculada ao seu usuário. Na aprovação, o backend emite o Selo Sompo (CPC)
        na mesma transação.
      </p>

      {submitError && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-3 text-sm text-danger-dark"
          role="alert"
        >
          {submitError}
        </p>
      )}

      <div className="flex flex-col gap-2.5">
        {DECISION_OPTIONS.map((opt) => {
          const selected = decision === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              className={`flex min-h-16 cursor-pointer flex-col gap-0.5 rounded-[10px] border p-3 text-left text-ink transition-all duration-200 hover:border-line-strong ${
                selected ? OPTION_TONE[opt.tone] : 'border-line bg-surface-subtle'
              }`}
              aria-pressed={selected}
              onClick={() => {
                setDecision(opt.value)
                setSubmitError(null)
              }}
            >
              <span className="text-base font-extrabold">{opt.label}</span>
              <span className="text-[13px] text-ink">{opt.description}</span>
            </button>
          )
        })}
      </div>

      {decision === 'APPROVED_SEAL' && (
        <fieldset className="m-0 flex flex-col gap-2 rounded-[10px] border border-line p-3.5">
          <legend className="p-0 text-[13px] font-bold text-ink-muted">
            Evidências revisadas (obrigatório para aprovar)
          </legend>
          {evidence.length === 0 ? (
            <p className="m-0 border border-dashed border-line p-3.5 text-sm text-ink-muted">
              Nenhuma evidência disponível para esta vistoria.
            </p>
          ) : (
            evidence.map((ev) => {
              const checked = selectedEvidence.includes(ev.id)
              return (
                <label
                  key={ev.id}
                  className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border px-3 py-2 text-[14.5px] text-ink transition-colors ${
                    checked ? 'border-brand-site bg-brand-soft' : 'border-line bg-surface-subtle'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-brand-site"
                    checked={checked}
                    onChange={() => toggleEvidence(ev.id)}
                  />
                  <span>
                    {SLOT_LABEL[ev.slot]} · {ev.status}
                  </span>
                </label>
              )
            })
          )}
        </fieldset>
      )}

      {(decision === 'REJECTED' || decision === 'RE_INSPECTION_REQUESTED') && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-ink-muted">Motivo da decisão (obrigatório)</span>
          <textarea
            className="min-h-[96px] w-full resize-y rounded-[10px] border border-line-strong bg-surface px-3.5 py-3 text-[15px] text-ink placeholder:text-ink-soft transition focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand-soft"
            value={comments}
            onChange={(e) => {
              setComments(e.target.value)
              setSubmitError(null)
            }}
            placeholder="Descreva o motivo de forma clara e auditável…"
            rows={4}
          />
        </label>
      )}

      <Button className="w-full" disabled={!canSubmit} onClick={() => setConfirmOpen(true)}>
        Confirmar decisão
      </Button>

      {confirmOpen && decision && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6" onClick={() => setConfirmOpen(false)}>
          <div
            className="w-full max-w-[480px] rounded-[15px] border border-line bg-surface p-[22px] shadow-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="review-confirm-title" className="m-0 mb-2.5 text-xl font-extrabold text-ink">
              Confirmar {selectedOption?.label.toLowerCase()}
            </h2>
            <p className="m-0 mb-[18px] text-[14.5px] text-ink">
              Tem certeza? A decisão é auditável e vinculada ao seu usuário
              {requiresComments ? ', e o motivo será registrado no histórico da vistoria.' : '.'}
            </p>
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={submitting}>
                Cancelar
              </Button>
              <Button onClick={() => void submitDecision()} disabled={submitting}>
                {submitting ? 'Registrando…' : 'Confirmar'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
