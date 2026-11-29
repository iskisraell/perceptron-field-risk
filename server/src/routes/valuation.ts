/**
 * valuation.ts — piloto de valorização de mercado FIPE (S8).
 *
 * Lê a referência curada (server/db/fixtures/demo/fipe-reference.json) da Tabela
 * FIPE de Máquinas Agrícolas. É parâmetro de referência — nunca valor exato.
 * O contrato expõe a fonte, a data e a cobertura (ADR/roadmap: "não prometer
 * valor FIPE exato").
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Router } from 'express'
import { z } from 'zod'

import { authed } from '../lib/http'
import { parseQuery } from '../lib/validation'

const fixtureUrl = new URL('../../db/fixtures/demo/fipe-reference.json', import.meta.url)
const FIPE = JSON.parse(readFileSync(fileURLToPath(fixtureUrl), 'utf8')) as {
  _meta: { source: string; referenceDate: string; disclaimer: string }
  machines: Array<{ make: string; model: string; type: string; year: number; priceReference: number; priceRange: [number, number] }>
}

const valuationQuerySchema = z.object({
  make: z.string().min(1),
  model: z.string().min(1),
  year: z.coerce.number().int().optional(),
})

export const valuationRouter = Router()

// GET /api/valuation?make=&model=&year=
valuationRouter.get(
  '/',
  ...authed(['RURAL_USER', 'SOMPO_REVIEWER', 'FIELD_OPERATOR', 'DATA_ADMIN_DEMO'], async (req, res) => {
    const query = parseQuery(valuationQuerySchema, req.query, req.requestId)
    const make = query.make.trim().toLowerCase()
    const model = query.model.trim().toLowerCase()
    const year = query.year

    const byExact = FIPE.machines.find(
      (m) => m.make.toLowerCase() === make && m.model.toLowerCase() === model && m.year === year,
    )
    const byModel = FIPE.machines.find((m) => m.make.toLowerCase() === make && m.model.toLowerCase() === model)
    const entry = byExact ?? byModel ?? null

    res.status(200).json({
      source: FIPE._meta.source,
      referenceDate: FIPE._meta.referenceDate,
      disclaimer: FIPE._meta.disclaimer,
      query: { make: query.make, model: query.model, year: year ?? null },
      entry: entry
        ? {
            make: entry.make,
            model: entry.model,
            type: entry.type,
            year: entry.year,
            priceReference: entry.priceReference,
            priceRange: entry.priceRange,
          }
        : null,
      method: entry ? (byExact ? 'exact-year' : 'model-fallback') : 'not-found',
    })
  }),
)
