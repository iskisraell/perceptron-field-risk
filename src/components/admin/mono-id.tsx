/**
 * mono-id.tsx — exibe IDs técnicos (uuid, user_…, request_id) em monospace e
 * permite copiar com um toque. Helper interno do console técnico (DATA_ADMIN_DEMO).
 *
 * O valor exibido é sempre o ID original (sem truncamento semântico): copiar é
 * um atalho de auditoria, nunca transformação de dado.
 */

import { useEffect, useRef, useState } from 'react'

export interface MonoIdProps {
  value: string
  maxWidth?: number
}

export function MonoId({ value, maxWidth }: MonoIdProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
    }
  }, [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Clipboard indisponível (ex.: contexto não-seguro). Copiar é opcional.
      return
    }
    setCopied(true)
    timerRef.current = window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <button
      type="button"
      className={`inline-flex max-w-[220px] cursor-pointer items-center gap-1.5 rounded-[6px] border border-transparent bg-transparent px-1.5 py-0.5 align-middle font-mono text-[12px] transition hover:border-line ${
        copied ? 'text-success' : 'text-ink hover:text-ink'
      }`}
      onClick={() => void copy()}
      title={copied ? 'Copiado' : 'Copiar ID'}
      aria-label={`Copiar ${value}`}
      style={maxWidth != null ? { maxWidth } : undefined}
    >
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{value}</span>
      {copied && (
        <span className="font-extrabold text-success" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  )
}
