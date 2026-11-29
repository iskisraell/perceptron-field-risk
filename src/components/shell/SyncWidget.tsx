/**
 * SyncWidget.tsx — agregado GLOBAL de sincronização do shell.
 *
 * Reusa `lib/offline` direto (probeHealth/subscribeNetwork/syncAll de sync.ts +
 * listJobs de queue.ts). A fila do IndexedDB é o estado de verdade; nenhum
 * timestamp é fabricado ("há X min" nunca aparece).
 *
 * Não introduz store global: é hook + componente local. O estado é compartilhado
 * pela assinatura do subscribeNetwork e pelo refresh do próprio widget; quem
 * mais precisar, usa `useSyncStatus`.
 */
import { useCallback, useEffect, useState } from 'react'
import { COMMON, SHELL } from '../../lib/copy'
import { listJobs } from '../../lib/offline/queue'
import { probeHealth, subscribeNetwork, syncAll } from '../../lib/offline/sync'
import { Icon } from '../ui/Icon'

export interface SyncState {
  online: boolean | null
  pendingJobs: number
  needsAttention: boolean
  syncing: boolean
  refresh: () => Promise<void>
  runSync: () => Promise<void>
}

const PENDING_STATUSES = ['PENDING', 'SYNCING', 'NEEDS_ATTENTION'] as const

function countPending(jobs: { status: string }[]): { pending: number; attention: boolean } {
  const active = jobs.filter((j) =>
    PENDING_STATUSES.some((s) => s === j.status),
  )
  return {
    pending: active.length,
    attention: active.some((j) => j.status === 'NEEDS_ATTENTION'),
  }
}

export function useSyncStatus(intervalMs = 15_000): SyncState {
  const [online, setOnline] = useState<boolean | null>(null)
  const [pendingJobs, setPendingJobs] = useState(0)
  const [needsAttention, setNeedsAttention] = useState(false)
  const [syncing, setSyncing] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const jobs = await listJobs()
      const { pending, attention } = countPending(jobs)
      setPendingJobs(pending)
      setNeedsAttention(attention)
    } catch {
      // IndexedDB indisponível (ex.: contexto privado) → fila vazia, sem erro.
      setPendingJobs(0)
      setNeedsAttention(false)
    }
  }, [])

  const runSync = useCallback(async () => {
    setSyncing(true)
    try {
      await probeHealth(3000)
      await syncAll()
      await refresh()
    } finally {
      setSyncing(false)
    }
  }, [refresh])

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const ok = await probeHealth(3000)
      if (!cancelled) setOnline(ok)
    })()
    void refresh()

    const unsubscribe = subscribeNetwork((nowOnline) => {
      if (!cancelled) setOnline(nowOnline)
    })

    const timer = setInterval(() => {
      void (async () => {
        const ok = await probeHealth(3000)
        if (!cancelled) setOnline(ok)
        await refresh()
      })()
    }, intervalMs)

    return () => {
      cancelled = true
      unsubscribe()
      clearInterval(timer)
    }
  }, [refresh, intervalMs])

  return { online, pendingJobs, needsAttention, syncing, refresh, runSync }
}

function dotClass(online: boolean | null, pendingJobs: number): string {
  if (online === null) return 'bg-gray-400'
  if (online) return pendingJobs > 0 ? 'bg-warning' : 'bg-success'
  return 'bg-warning'
}

function pluralVistoria(n: number): string {
  return n === 1 ? 'vistoria' : 'vistorias'
}

export function SyncWidget({ compact = false, iconOnly = false }: { compact?: boolean; iconOnly?: boolean }) {
  const { online, pendingJobs, needsAttention, syncing, runSync } = useSyncStatus()

  if (compact) {
    const text =
      online === null
        ? COMMON.verificandoConexao
        : online
          ? pendingJobs > 0
            ? `${pendingJobs} ${pluralVistoria(pendingJobs)} ${SHELL.aguardandoEnvio}`
            : COMMON.online
          : SHELL.semConexao
    if (iconOnly) {
      return (
        <button
          type="button"
          onClick={() => void runSync()}
          disabled={syncing}
          aria-label={text}
          className="grid size-9 place-items-center rounded-[10px] text-ink-muted transition hover:bg-surface-subtle hover:text-ink disabled:opacity-60"
        >
          <span className="relative grid size-5 place-items-center">
            <span aria-hidden="true" className={`absolute right-0 top-0 size-1.5 rounded-full ${dotClass(online, pendingJobs)}`} />
            <Icon name="sync" className={`text-[18px] ${syncing ? 'animate-spin' : ''}`} />
          </span>
        </button>
      )
    }

    return (
      <span
        role="status"
        aria-live="polite"
        title={SHELL.sincronizacaoLocal}
        className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-bold text-ink-muted"
      >
        <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${dotClass(online, pendingJobs)}`} />
        <span className="truncate">{text}</span>
      </span>
    )
  }

  let title: string
  let sub: string
  if (online === null) {
    title = COMMON.verificandoConexao
    sub = ''
  } else if (online && pendingJobs === 0) {
    title = SHELL.tudoSincronizado
    sub = COMMON.online
  } else if (online && pendingJobs > 0) {
    title = `${pendingJobs} ${pluralVistoria(pendingJobs)} ${SHELL.aguardandoEnvio}`
    sub = SHELL.feitasNoCampo
  } else if (!online && pendingJobs > 0) {
    title = `${pendingJobs} ${SHELL.vistoriasSalvas}`
    sub = SHELL.semConexaoSub
  } else {
    title = SHELL.semConexao
    sub = SHELL.dadosDesatualizados
  }
  if (needsAttention && pendingJobs > 0) {
    sub = `${sub} · ${SHELL.requerAtencao}`
  }

  return (
    <div
      role="status"
      aria-live="polite"
      title={SHELL.sincronizacaoLocal}
      className="flex w-full items-center gap-2.5 rounded-[15px] border border-line bg-surface-subtle px-3 py-2.5 transition hover:border-line-strong"
    >
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dotClass(online, pendingJobs)}`} />
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-[12.5px] leading-tight text-ink">{title}</strong>
        {sub && <span className="block truncate text-[11px] text-ink-muted">{sub}</span>}
      </span>
      {pendingJobs > 0 && (
        <button
          type="button"
          onClick={() => void runSync()}
          disabled={syncing}
          className="shrink-0 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-extrabold text-brand transition hover:bg-brand-soft/70 disabled:opacity-60"
        >
          {syncing ? 'Enviando…' : COMMON.enviarAgora}
        </button>
      )}
    </div>
  )
}
