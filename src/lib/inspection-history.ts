/**
 * inspection-history.ts — filtragem pura do histórico por detalhe confirmado.
 *
 * A listagem `GET /api/inspections` retorna a resposta AUTORIZADA do produtor,
 * mas o score/classificação do formato B só existe no detalhe
 * (`GET /api/inspections/:id`). Um id fora do escopo (403/404) NÃO pode
 * materializar linha no histórico: o item só renderiza quando o mesmo detalhe
 * autorizado retorna 200 e pertence à listagem.
 *
 * Regra de produto: nenhum dado fora do escopo do usuário/fazenda/assignment é
 * renderizado. 403/404 de item são descartados em silêncio; falhas não
 * relacionadas a escopo viram erro genérico sem renderizar a linha não confirmada.
 */

import { isApiError, type Inspection } from './api'

export interface ConfirmedInspections {
  /** Detalhes confirmados (200 + id da listagem) — única fonte de li/score/Link. */
  confirmed: Inspection[]
  /** Houve falha não relacionada a escopo (rede/5xx) em algum item. */
  hasUnrelatedFailure: boolean
}

/** Códigos de escopo: a linha não pertence ao usuário/fazenda/assignment. */
function isScopeRejection(err: unknown): boolean {
  return isApiError(err) && (err.status === 403 || err.status === 404)
}

/**
 * Cruza a resposta autorizada da listagem com os resultados dos detalhes.
 * Cada posição é confirmada somente quando o detalhe resolve 200 E o `id`
 * do detalhe casa com a linha da mesma posição (mesma resposta autorizada).
 */
export function collectConfirmedInspections(
  listed: Inspection[],
  settled: PromiseSettledResult<Inspection>[],
): ConfirmedInspections {
  const confirmed: Inspection[] = []
  let hasUnrelatedFailure = false

  settled.forEach((result, i) => {
    const row = listed[i]
    if (!row) return
    if (result.status === 'fulfilled' && result.value.id === row.id) {
      confirmed.push(result.value)
      return
    }
    if (result.status === 'rejected' && !isScopeRejection(result.reason)) {
      hasUnrelatedFailure = true
    }
  })

  return { confirmed, hasUnrelatedFailure }
}