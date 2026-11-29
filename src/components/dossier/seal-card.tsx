/**
 * seal-card.tsx — cartão do Selo Sompo (S-A).
 *
 * Usado no dossiê público e no perfil do equipamento do produtor. Layout
 * compacto e imprimível: no print só o cartão aparece (as ações ficam ocultas
 * via `print:hidden`) e o QR aponta para o dossiê público.
 */
import { type ReactNode } from 'react'

import { SEAL_CARD } from '../../lib/copy'
import { formatDate } from '../../lib/format'
import { DossierQrCode } from './qr-code'

/** URL pública do dossiê a partir do token cru (o token só existe no cliente). */
export function dossierUrlForToken(token: string): string {
  return `${window.location.origin}/dossier/${encodeURIComponent(token)}`
}

interface SealCardProps {
  equipmentLabel: string
  validUntil?: string | null
  /** Token cru do QR; quando ausente, o cartão mostra a instrução de geração. */
  token?: string | null
  /** Texto mostrado quando ainda não há token. */
  emptyHint?: string
  /** Slot de ações (gerar QR, copiar, imprimir). Oculto na impressão. */
  actions?: ReactNode
  className?: string
}

export function SealCard({ equipmentLabel, validUntil, token, emptyHint, actions, className = '' }: SealCardProps) {
  const url = token ? dossierUrlForToken(token) : null

  return (
    <div
      className={`print-card rounded-[15px] border border-line bg-surface p-5 shadow-card ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="m-0 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
            <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-brand-site" />
            {SEAL_CARD.titulo}
          </p>
          <p className="m-0 mt-1 text-[12.5px] text-ink-muted">{SEAL_CARD.legenda}</p>
          <p className="m-0 mt-4 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-soft">
            {SEAL_CARD.emitidoPara}
          </p>
          <p className="m-0 text-[17px] font-extrabold text-ink">{equipmentLabel}</p>
          {validUntil && (
            <p className="m-0 mt-2 text-[13px] text-ink">
              <strong className="font-bold">{SEAL_CARD.validoAte}</strong> {formatDate(validUntil)}
            </p>
          )}
        </div>

        <div className="mx-auto flex shrink-0 flex-col items-center gap-1.5 sm:mx-0">
          {url ? (
            <>
              <div className="rounded-[10px] border border-line bg-white p-2">
                <DossierQrCode value={url} size={116} />
              </div>
              <span className="max-w-[160px] text-center text-[10.5px] font-bold leading-snug text-ink-muted">
                {SEAL_CARD.qrCaption}
              </span>
            </>
          ) : (
            <div className="grid size-[132px] place-items-center rounded-[10px] border border-dashed border-line-strong bg-surface-subtle px-3 text-center">
              <span className="text-[11.5px] leading-snug text-ink-muted">
                {emptyHint ?? SEAL_CARD.avisoRotacao}
              </span>
            </div>
          )}
        </div>
      </div>

      {url && (
        <p className="m-0 mt-3 break-all rounded-[10px] border border-line bg-surface-subtle px-3 py-2 font-mono text-[11px] text-ink-muted">
          {url}
        </p>
      )}

      {actions && <div className="mt-4 flex flex-wrap gap-2.5 print:hidden">{actions}</div>}
    </div>
  )
}
