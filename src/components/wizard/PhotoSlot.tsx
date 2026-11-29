/**
 * PhotoSlot.tsx — captura de foto por slot (spec UX §2.3).
 *
 * - Captura obrigatoriamente in-app via `<input type=file accept="image/*" capture>`
 *   (binding de câmera, não importação de galeria).
 * - No device: strip de EXIF + re-encode JPEG via canvas + sha256/sizeBytes
 *   (`processImageFile`), antes de qualquer upload.
 * - Fluxo: capturar → prévia → "Refazer" | "Usar esta foto" → confirmado.
 * - Badge reflete o estado local (CAPTURED→SIGNED→UPLOADED→CONFIRMED) e, quando
 *   conhecido, o estado do servidor (NEEDS_REVIEW → "Foto em análise pela Sompo").
 */

import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { EvidenceSlot, EvidenceStatus } from '../../lib/api'
import { processImageFile, qualityHintLabel, type ProcessedImage } from '../../lib/offline/image'
import type { LocalEvidenceStatus, StoredPhoto } from '../../lib/offline/queue'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'

interface Props {
  slot: EvidenceSlot
  label: string
  hint: string
  /** Foto já persistida no rascunho local (store evidence). */
  captured: StoredPhoto | null
  localStatus: LocalEvidenceStatus | null
  serverStatus?: EvidenceStatus
  busy: boolean
  onConfirm: (slot: EvidenceSlot, photo: StoredPhoto) => Promise<void>
  onRetake: (slot: EvidenceSlot) => void
}

const TONE_TO_CHIP: Record<string, ChipTone> = {
  ok: 'green',
  busy: 'amber',
  warn: 'amber',
  err: 'red',
}

export function PhotoSlot({ slot, label, hint, captured, localStatus, serverStatus, busy, onConfirm, onRetake }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<ProcessedImage | null>(null)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A foto exibida é a pendente (prévia) ou a já capturada/persistida.
  const preview = pending ?? captured
  const previewBlob = preview?.blob ?? null
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!previewBlob) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(previewBlob)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [previewBlob])

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // permite recapturar o mesmo arquivo
    if (!file) return
    setProcessing(true)
    setError(null)
    try {
      const processed = await processImageFile(file)
      setPending(processed)
    } catch {
      setError('Não foi possível processar a foto. Tente novamente.')
    } finally {
      setProcessing(false)
    }
  }

  async function handleConfirm() {
    if (!pending) return
    setError(null)
    try {
      await onConfirm(slot, { ...pending, slot })
      setPending(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar a foto.')
    }
  }

  function handleRetake() {
    if (pending) {
      setPending(null)
      return
    }
    if (captured) onRetake(slot)
    inputRef.current?.click()
  }

  const statusBadge = badgeFor(localStatus, serverStatus)

  return (
    <Card className="p-3.5">
      <div className="flex items-center justify-between gap-2.5">
        <span className="text-base font-bold text-ink">{label}</span>
        {statusBadge && <Chip tone={TONE_TO_CHIP[statusBadge.tone] ?? 'neutral'}>{statusBadge.label}</Chip>}
      </div>
      <p className="mb-2.5 mt-1 text-[13px] text-ink-muted">{hint}</p>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label={`${label}, tirar foto`}
        onChange={(e) => void handleFile(e)}
      />

      {previewUrl ? (
        <div className="mb-2.5">
          <img
            src={previewUrl}
            alt={`Prévia da ${label}`}
            className="block max-h-[280px] w-full border border-line bg-black object-contain"
          />
        </div>
      ) : (
        <div className="mb-2.5 grid min-h-[120px] place-items-center rounded-[10px] border border-dashed border-line-strong text-sm text-ink-muted">
          Nenhuma foto ainda
        </div>
      )}

      {pending && pending.qualityHints.length > 0 && (
        <p className="mb-2 text-[13px] text-warning">
          {pending.qualityHints.map((h) => qualityHintLabel(h)).join(' · ')}. Refaça para evitar revisão manual.
        </p>
      )}

      {serverStatus === 'NEEDS_REVIEW' && (
        <p className="mb-2 text-[13px] text-warning">Foto em análise pela Sompo (pode impedir o envio até resolução).</p>
      )}

      <div className="flex gap-2.5">
        {!pending && !captured && (
          <Button className="w-full" onClick={() => inputRef.current?.click()} disabled={busy || processing}>
            {processing ? 'Processando…' : 'Tirar foto'}
          </Button>
        )}
        {pending && (
          <>
            <Button variant="ghost" onClick={handleRetake}>
              Refazer
            </Button>
            <Button onClick={() => void handleConfirm()}>Usar esta foto</Button>
          </>
        )}
        {!pending && captured && (
          <Button variant="ghost" onClick={handleRetake} disabled={busy}>
            Refazer
          </Button>
        )}
      </div>

      {error && <p className="mt-2 text-[13.5px] text-danger">{error}</p>}
    </Card>
  )
}

function badgeFor(local: LocalEvidenceStatus | null, server: EvidenceStatus | undefined): { label: string; tone: string } | null {
  if (server === 'NEEDS_REVIEW') return { label: 'Em análise', tone: 'warn' }
  if (server === 'FAILED') return { label: 'Falha', tone: 'err' }
  if (local === 'CONFIRMED') return { label: 'Feito', tone: 'ok' }
  if (local === 'UPLOADED') return { label: 'Enviado', tone: 'ok' }
  if (local === 'SIGNED') return { label: 'Enviando…', tone: 'busy' }
  if (local === 'CAPTURED') return { label: 'Pendente (offline)', tone: 'busy' }
  if (local === 'FAILED') return { label: 'Atenção', tone: 'err' }
  return null
}
