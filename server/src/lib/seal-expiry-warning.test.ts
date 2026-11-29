/**
 * seal-expiry-warning.test.ts — aviso de vencimento do selo (S2b).
 *
 * Cobre o helper puro de limiar (`resolveSealExpiryWarning`) e o campo aditivo
 * do serializer do perfil (`currentSeal.expiryWarning`). É um SINAL DE ESTADO do
 * certificado: nunca score, classificação ou probabilidade.
 */
import { describe, expect, it } from 'vitest'

import { resolveSealExpiryWarning } from './seal-expiry'
import { serializeEquipmentProfile, type EquipmentProfileRow, type SealRow } from './serialize'

const NOW = new Date('2026-06-01T00:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

function inDays(days: number): Date {
  return new Date(NOW.getTime() + days * DAY_MS)
}

describe('resolveSealExpiryWarning — limiar puro (S2b)', () => {
  it('exatamente 30 dias → EXPIRING_30D (borda conta)', () => {
    expect(resolveSealExpiryWarning(inDays(30), NOW)).toBe('EXPIRING_30D')
  })

  it('exatamente 60 dias → EXPIRING_60D (borda conta)', () => {
    expect(resolveSealExpiryWarning(inDays(60), NOW)).toBe('EXPIRING_60D')
  })

  it('12 dias → EXPIRING_30D (30 tem precedência sobre 60)', () => {
    expect(resolveSealExpiryWarning(inDays(12), NOW)).toBe('EXPIRING_30D')
  })

  it('45 dias → EXPIRING_60D', () => {
    expect(resolveSealExpiryWarning(inDays(45), NOW)).toBe('EXPIRING_60D')
  })

  it('61 dias → null (nada vencendo)', () => {
    expect(resolveSealExpiryWarning(inDays(61), NOW)).toBeNull()
  })

  it('vencido no instante exato (validUntil == now) → null: expirado não é "vencendo"', () => {
    expect(resolveSealExpiryWarning(NOW, NOW)).toBeNull()
  })

  it('vencido no passado → null', () => {
    expect(resolveSealExpiryWarning(inDays(-10), NOW)).toBeNull()
  })

  it('sem data → null', () => {
    expect(resolveSealExpiryWarning(null, NOW)).toBeNull()
    expect(resolveSealExpiryWarning(undefined, NOW)).toBeNull()
  })
})

function profileRow(): EquipmentProfileRow {
  return {
    id: 'prof-1',
    equipmentId: 'eq-1',
    recomputeReason: 'INITIAL',
    recomputeKey: 'k1',
    configHash: 'cfg',
    profileVersion: 'perfil-v1',
    window: { included_count: 3, min_at: '2026-01-01T00:00:00Z', max_at: '2026-05-01T00:00:00Z', pending_review_count: 0 },
    verdictJson: {
      asset_score: 82,
      asset_classification: 'BAIXO',
      trend: 'ESTAVEL',
      trend_basis: 'Estável',
      axis_summary: {
        physical_condition: { trend: 'ESTAVEL', consistent: true, observations: [] },
        operational_compliance: { trend: 'ESTAVEL', consistent: true, observations: [] },
        context: { trend: 'ESTAVEL', consistent: true, observations: [] },
      },
      compliance: { consistent: true, consistent_axis: [], inconsistent_axis: [], observations: [] },
      history_flags: [],
      seal: { eligible: true, reason: 'ELIGIBLE', blocking_flags: [] },
      recommendation: 'Continuar monitorando.',
      awaiting_review: false,
      ai_confidence: 0.9,
      needs_human_review: false,
    },
    assetScore: 82,
    assetClassification: 'BAIXO',
    trend: 'ESTAVEL',
    sealEligible: true,
    aiConfidence: 0.9,
    needsHumanReview: false,
    model: 'gemini',
    modelVersion: 'v1',
    finishReason: 'OK',
    rowHash: 'row',
    prevHash: null,
    supersededBy: null,
    createdAt: new Date('2026-05-01T00:00:00Z'),
  }
}

function sealRow(overrides: Partial<SealRow> = {}): SealRow {
  return {
    id: 'seal-1',
    equipmentId: 'eq-1',
    inspectionId: 'insp-1',
    scoreSnapshotId: 'snap-1',
    equipmentProfileId: 'prof-1',
    reviewerDecisionId: null,
    status: 'ACTIVE',
    emittedAt: new Date('2026-05-01T00:00:00Z'),
    validUntil: inDays(24),
    issuedBy: 'reviewer-1',
    overrideByHuman: false,
    overrideReason: null,
    revocationReason: null,
    revokedAt: null,
    revokedBy: null,
    tokenHash: 'tok',
    sealHash: 'seal',
    prevSealHash: null,
    sealSignature: null,
    createdAt: new Date('2026-05-01T00:00:00Z'),
    ...overrides,
  }
}

describe('serializeEquipmentProfile — campo aditivo expiryWarning (S2b)', () => {
  it('expõe EXPIRING_30D sem mudar os campos existentes do selo', () => {
    const dto = serializeEquipmentProfile(profileRow(), { currentSeal: sealRow(), now: NOW })
    expect(dto.currentSeal).toMatchObject({
      status: 'ACTIVE',
      validUntil: inDays(24).toISOString(),
      expiryWarning: 'EXPIRING_30D',
    })
    // Campos pré-existentes do perfil continuam intactos (aditivo).
    expect(dto.assetScore).toBe(82)
    expect(dto.seal.eligible).toBe(true)
  })

  it('expõe EXPIRING_60D quando faltam 45 dias', () => {
    const dto = serializeEquipmentProfile(profileRow(), {
      currentSeal: sealRow({ validUntil: inDays(45) }),
      now: NOW,
    })
    expect(dto.currentSeal?.expiryWarning).toBe('EXPIRING_60D')
  })

  it('sem aviso quando o selo ainda está longe do vencimento', () => {
    const dto = serializeEquipmentProfile(profileRow(), {
      currentSeal: sealRow({ validUntil: inDays(120) }),
      now: NOW,
    })
    expect(dto.currentSeal?.expiryWarning).toBeUndefined()
  })

  it('sem aviso quando o selo já venceu (expirado é outro estado)', () => {
    const dto = serializeEquipmentProfile(profileRow(), {
      currentSeal: sealRow({ validUntil: inDays(-1) }),
      now: NOW,
    })
    expect(dto.currentSeal?.expiryWarning).toBeUndefined()
  })

  it('currentSeal ausente continua null (campo opcional)', () => {
    const dto = serializeEquipmentProfile(profileRow())
    expect(dto.currentSeal).toBeNull()
  })
})
