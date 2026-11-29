/**
 * use-inspection-detail.ts — hook do detalhe de uma vistoria (deep-link /produtor).
 * Envolve `loadInspectionDetail` com cancelamento por id e retry explícito.
 */

import { useCallback, useEffect, useState } from 'react'
import { isApiError, type Inspection } from '../../lib/api'
import { loadInspectionDetail } from '../../lib/inspection-detail'

export interface UseInspectionDetailResult {
  inspection: Inspection | null
  evidenceUrls: Record<string, string>
  loading: boolean
  error: string | null
  retry: () => void
}

export function useInspectionDetail(id: string | null): UseInspectionDetailResult {
  const [inspection, setInspection] = useState<Inspection | null>(null)
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!id) {
      setInspection(null)
      setEvidenceUrls({})
      setError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    // Limpa o detalhe anterior: erro de escopo (403/404) NUNCA pode reexibir
    // identidade/status/fotos/analise de uma vistoria já carregada.
    setInspection(null)
    setEvidenceUrls({})
    setLoading(true)
    setError(null)
    loadInspectionDetail(id)
      .then((data) => {
        if (cancelled) return
        setInspection(data.inspection)
        setEvidenceUrls(data.evidenceUrls)
      })
      .catch((err) => {
        if (cancelled) return
        setError(isApiError(err) ? err.message : 'Não foi possível carregar o detalhe da vistoria.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  return { inspection, evidenceUrls, loading, error, retry }
}