/**
 * config.test.ts — faixas de classificação e defaults do gate F1 (config.ts).
 *
 * Fonte: `rubric-vistoria.md` §4.1 (49 ∈ BAIXO) e `contracts-canonicos.md` §7.
 * O `classifyScore` é usado pelo guardião para validar a consistência
 * score↔classificação (fato binário de sanidade) — nunca para compor score.
 */
import { describe, expect, it } from 'vitest'

import {
  AI_CONFIDENCE_REVIEW_THRESHOLD,
  CLASSIFICATION_RANGES,
  MIN_FOR_ELIGIBILITY,
  MIN_FOR_TREND,
  MOTOR_CONFIG,
  WINDOW_DAYS,
  WINDOW_N,
  classifyScore,
  configHash,
} from './config'

describe('classifyScore — faixas de classificação (rubric-vistoria §4.1)', () => {
  it.each([
    [0, 'BAIXO'],
    [49, 'BAIXO'], // 49 pertence a BAIXO (sem gap)
    [50, 'MODERADO'],
    [69, 'MODERADO'],
    [70, 'ALTO'],
    [84, 'ALTO'],
    [85, 'CRITICO'],
    [100, 'CRITICO'],
  ] as const)('riskScore %i → %s', (score, expected) => {
    expect(classifyScore(score)).toBe(expected)
  })
})

describe('CLASSIFICATION_RANGES — quebras config-driven (49/69/84)', () => {
  it('define as faixas exatas do contrato', () => {
    expect(CLASSIFICATION_RANGES).toEqual({
      BAIXO: [0, 49],
      MODERADO: [50, 69],
      ALTO: [70, 84],
      CRITICO: [85, 100],
    })
  })
})

describe('MOTOR_CONFIG — gate F1 (contracts-canonicos §7, congelado para o F2)', () => {
  it('janela do perfil: N=5, 365 dias, mínimos 2/2', () => {
    expect(WINDOW_N).toBe(5)
    expect(WINDOW_DAYS).toBe(365)
    expect(MIN_FOR_TREND).toBe(2)
    expect(MIN_FOR_ELIGIBILITY).toBe(2)
    expect(MOTOR_CONFIG.window).toEqual({
      n: 5,
      days: 365,
      minForTrend: 2,
      minForEligibility: 2,
    })
  })

  it('threshold de revisão: ai_confidence < 0.60 (C7)', () => {
    expect(AI_CONFIDENCE_REVIEW_THRESHOLD).toBe(0.6)
    expect(MOTOR_CONFIG.ai.confidenceReviewThreshold).toBe(0.6)
  })

  it('config_hash é determinístico (mesmo input → mesmo hash)', () => {
    expect(configHash()).toBe(configHash())
  })

  it('config_hash muda quando o config muda (auditabilidade do config_hash)', () => {
    // `MOTOR_CONFIG` é `as const` — o override de threshold exige cast para o tipo do parâmetro.
    const alt = {
      ...MOTOR_CONFIG,
      ai: { ...MOTOR_CONFIG.ai, confidenceReviewThreshold: 0.5 },
    } as unknown as Parameters<typeof configHash>[0]
    expect(configHash(alt)).not.toBe(configHash())
  })
})
