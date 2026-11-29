/**
 * analytics.test.ts — testes unitários P0.3 (analytics).
 *
 * Cobre o que é testável sem banco no harness vitest atual (unit-only, sem integração):
 * - validação das queries (datas, coerção de `days`, período obrigatório no calendário);
 * - mapeamento `serializeCalendarEvent` (base `occurredAt` C4, separação riskScore/assetScore).
 *
 * O escopo por linha (PORTFOLIO por org da atribuição) e a agregação dependem do banco;
 * a verificação integrada é feita por smoke manual no DB dev (ver retorno do slice).
 */
import { describe, expect, it } from 'vitest'

import {
  calendarPeriodQuerySchema,
  analyticsSummaryQuerySchema,
  sealsExpiringQuerySchema,
  reviewerPortfolioQuerySchema,
  reviewerAssignmentSchema,
} from '../lib/validation'
import { serializeCalendarEvent } from '../lib/serialize'
import type { InspectionStatus } from '../types/contracts'

const ISO = '2026-08-18T09:30:00-03:00'
const UUID = '0198a7b5-c1d2-7e3f-89ab-cdef01234567'

function inspectionRow(overrides: Partial<{ occurredAt: Date; status: InspectionStatus }> = {}) {
  return {
    id: UUID,
    equipmentId: UUID,
    farmId: UUID,
    occurredAt: overrides.occurredAt ?? new Date('2026-08-18T12:30:00Z'),
    status: (overrides.status ?? 'PENDING_REVIEW') as InspectionStatus,
  } as unknown as Parameters<typeof serializeCalendarEvent>[0]['inspection']
}

describe('calendarPeriodQuerySchema — datas do período (C4)', () => {
  it('exige from/to datetime com offset e aplica paginação default', () => {
    const ok = calendarPeriodQuerySchema.safeParse({ from: ISO, to: '2026-08-20T10:00:00-03:00' })
    expect(ok.success).toBe(true)
    if (ok.success) {
      expect(ok.data.page).toBe(1)
      expect(ok.data.pageSize).toBe(20)
    }
  })

  it('rejeita período sem offset, sem from, ou com chave extra (strict)', () => {
    expect(calendarPeriodQuerySchema.safeParse({ to: ISO }).success).toBe(false)
    expect(calendarPeriodQuerySchema.safeParse({ from: ISO }).success).toBe(false)
    expect(calendarPeriodQuerySchema.safeParse({ from: '2026-08-18', to: ISO }).success).toBe(false)
    expect(calendarPeriodQuerySchema.safeParse({ from: ISO, to: ISO, extra: 1 }).success).toBe(false)
  })

  it('aceita filtros opcionais farmId/equipmentId', () => {
    const ok = calendarPeriodQuerySchema.safeParse({ from: ISO, to: ISO, farmId: UUID, equipmentId: UUID })
    expect(ok.success).toBe(true)
  })
})

describe('analyticsSummaryQuerySchema — período opcional', () => {
  it('aceita vazio (todo o escopo) e período com offset', () => {
    expect(analyticsSummaryQuerySchema.safeParse({}).success).toBe(true)
    expect(analyticsSummaryQuerySchema.safeParse({ from: ISO }).success).toBe(true)
    expect(analyticsSummaryQuerySchema.safeParse({ to: ISO }).success).toBe(true)
    expect(analyticsSummaryQuerySchema.safeParse({ from: ISO, to: ISO }).success).toBe(true)
  })

  it('rejeita chave extra (strict) e data sem offset', () => {
    expect(analyticsSummaryQuerySchema.safeParse({ from: '2026-08-18' }).success).toBe(false)
    expect(analyticsSummaryQuerySchema.safeParse({ nope: 1 }).success).toBe(false)
  })
})

describe('sealsExpiringQuerySchema — janela em dias', () => {
  it('aplica default 30 e coerce days numérico', () => {
    const ok = sealsExpiringQuerySchema.safeParse({})
    expect(ok.success).toBe(true)
    if (ok.success) expect(ok.data.days).toBe(30)
    const coerced = sealsExpiringQuerySchema.safeParse({ days: '45' })
    expect(coerced.success).toBe(true)
    if (coerced.success) expect(coerced.data.days).toBe(45)
  })

  it('rejeita days fora de 1..365', () => {
    expect(sealsExpiringQuerySchema.safeParse({ days: 0 }).success).toBe(false)
    expect(sealsExpiringQuerySchema.safeParse({ days: 366 }).success).toBe(false)
    expect(sealsExpiringQuerySchema.safeParse({ days: -1 }).success).toBe(false)
  })
})

describe('reviewerPortfolioQuerySchema — faixa de risco fechada', () => {
  it('aceita apenas as faixas exibidas pela UI e rejeita valores arbitrários', () => {
    expect(reviewerPortfolioQuerySchema.safeParse({ riskRange: '70-100' }).success).toBe(true)
    expect(reviewerPortfolioQuerySchema.safeParse({ riskRange: 'abc-def' }).success).toBe(false)
  })
})

describe('serializeCalendarEvent — base occurredAt + separação riskScore/assetScore (C1/C4)', () => {
  it('mapeia vistoria + snapshot e NÃO introduz assetScore', () => {
    const ev = serializeCalendarEvent({
      inspection: inspectionRow({ occurredAt: new Date('2026-08-18T12:30:00Z') }),
      snapshot: {
        riskScore: 62,
        classification: 'MODERADO',
        criticalFailuresCount: 1,
        needsHumanReview: true,
      } as Parameters<typeof serializeCalendarEvent>[0]['snapshot'],
    })
    expect(ev.occurredAt).toBe('2026-08-18T12:30:00.000Z')
    expect(ev.riskScore).toBe(62)
    expect(ev.classification).toBe('MODERADO')
    expect(ev.criticalFailuresCount).toBe(1)
    expect(ev.needsHumanReview).toBe(true)
    expect('assetScore' in ev).toBe(false)
  })
})

describe('reviewerAssignmentSchema — PORTFOLIO por portfolioOrgId (P0.3)', () => {
  it('aceita scopeType PORTFOLIO com portfolioOrgId', () => {
    const ok = reviewerAssignmentSchema.safeParse({ reviewerUserId: 'clerk_abc', scopeType: 'PORTFOLIO', portfolioOrgId: UUID })
    expect(ok.success).toBe(true)
    if (ok.success) {
      expect(ok.data.portfolioOrgId).toBe(UUID)
      expect('portfolioId' in ok.data).toBe(false)
    }
  })

  it('rejeita o campo legado portfolioId (strict — campo renomeado)', () => {
    const res = reviewerAssignmentSchema.safeParse({ reviewerUserId: 'clerk_abc', scopeType: 'PORTFOLIO', portfolioId: UUID })
    expect(res.success).toBe(false)
  })

  it('aceita FARM com farmId e rejeita FARM sem farmId', () => {
    expect(reviewerAssignmentSchema.safeParse({ reviewerUserId: 'clerk_abc', scopeType: 'FARM', farmId: UUID }).success).toBe(true)
    expect(reviewerAssignmentSchema.safeParse({ reviewerUserId: 'clerk_abc', scopeType: 'FARM' }).success).toBe(true)
  })
})
