/**
 * inspection-detail.ts — carregamento compartilhado do detalhe de uma vistoria.
 *
 * Único ponto de contrato para abrir uma inspeção (produtor dono ou revisor com
 * assignment): GET /api/inspections/:id + GET /api/evidence/:id/signed-url por
 * evidência (api-contract §8/§9). Falhas de signed URL por item NÃO derrubam o
 * detalhe: a URL ausente cai no estado "Evidência indisponível" na thumbnail.
 */

import { apiClient, type Inspection } from './api'

export interface InspectionDetailData {
  inspection: Inspection
  /** id da evidência → URL assinada (só as que resolveram). */
  evidenceUrls: Record<string, string>
}

export async function loadInspectionDetail(id: string): Promise<InspectionDetailData> {
  const inspection = await apiClient.inspections.get(id)
  const evidenceUrls: Record<string, string> = {}
  const evidence = inspection.evidence ?? []
  const results = await Promise.allSettled(evidence.map((e) => apiClient.evidence.signedUrl(e.id)))
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') evidenceUrls[evidence[i].id] = r.value.url
  })
  return { inspection, evidenceUrls }
}