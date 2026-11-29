/**
 * useSync.ts — conectividade + estado da fila/evidências de um rascunho.
 *
 * - Sonda ativa: `probeHealth` com timeout curto (spec §1.3) a cada 10s.
 * - Sonda passiva: resultado real das chamadas (o motor `syncAll` notifica).
 * - Refresh periódico das evidências/jobs do rascunho (a fila é o estado de verdade).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { listEvidenceByDraft, listJobsByClientRequestId, type EvidenceRecord, type OutboxJob } from '../../lib/offline/queue'
import { probeHealth, subscribeNetwork, syncAll } from '../../lib/offline/sync'

export interface SyncState {
  /** `null` = ainda desconhecido (verificando). */
  online: boolean | null
  evidence: EvidenceRecord[]
  jobs: OutboxJob[]
  refresh: (clientRequestId?: string) => Promise<void>
  runSync: () => Promise<void>
  setOnline: (online: boolean) => void
}

export function useSync(clientRequestId: string | null): SyncState {
  const [online, setOnline] = useState<boolean | null>(null)
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([])
  const [jobs, setJobs] = useState<OutboxJob[]>([])
  const refreshing = useRef(false)

  const refresh = useCallback(async (id?: string) => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      const cid = id ?? clientRequestId
      if (cid) {
        setEvidence(await listEvidenceByDraft(cid))
        setJobs(await listJobsByClientRequestId(cid))
      }
    } finally {
      refreshing.current = false
    }
  }, [clientRequestId])

  const runSync = useCallback(async () => {
    if (!clientRequestId) return
    const ok = await probeHealth()
    setOnline(ok)
    await syncAll(clientRequestId)
    await refresh(clientRequestId)
  }, [clientRequestId, refresh])

  // Sonda passiva: o motor de sync notifica quando detecta online/offline.
  useEffect(() => {
    return subscribeNetwork(setOnline)
  }, [])

  // Sonda ativa + refresh periódico do rascunho + processa jobs pendentes.
  useEffect(() => {
    if (!clientRequestId) return
    void refresh(clientRequestId)
    const interval = setInterval(() => {
      void (async () => {
        const ok = await probeHealth()
        setOnline(ok)
        await syncAll(clientRequestId)
        await refresh(clientRequestId)
      })()
    }, 10_000)
    return () => clearInterval(interval)
  }, [clientRequestId, refresh])

  return { online, evidence, jobs, refresh, runSync, setOnline }
}
