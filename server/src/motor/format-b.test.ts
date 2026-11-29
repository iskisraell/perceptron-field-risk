/**
 * format-b.test.ts — parse Zod do formato B (vistoria) e do veredito do perfil.
 *
 * Fonte canônica: `contracts-canonicos.md` §1.1 (formato B) e §2.1 (perfil);
 * JSON Schema `schema_version=format-b.1` (`prompts/gemini-vistoria-v1.md` §4).
 * O guardião de sanidade usa `parseFormatB`/`parseProfileVerdict` na borda.
 */
import { describe, expect, it } from 'vitest'

import { parseFormatB, parseProfileVerdict, type FormatB, type EquipmentProfileVerdict } from './format-b'

/** Exemplo canônico do formato B (contracts-canonicos §1.1 + schema-sql §6). */
const canonicalFormatB: FormatB = {
  riskScore: 62,
  classification: 'MODERADO',
  axis: {
    physical_condition: {
      verdict: 'MODERADO',
      factors: ['desgaste_moderado'],
      observations: ['desgaste em esteira (observado)', 'sem vazamento visível'],
    },
    operational_compliance: {
      verdict: 'ALTO',
      factors: ['manutencao_atrasada', 'epi_ausente'],
      observations: ['manutenção atrasada (declarado)', 'EPI ausente (declarado)'],
    },
    context: {
      verdict: 'ATENCAO',
      factors: ['clima_atencao', 'proximidade_agua'],
      observations: ['chuva forte prevista', 'proximidade de água'],
    },
  },
  divergence: ['checklist declara sem vazamento, mas imagem sugere possível vazamento'],
  evidence_flags: [],
  ai_confidence: 0.84,
  needs_human_review: false,
  recommendation: 'Manutenção preventiva recomendada antes do próximo ciclo.',
}

describe('parseFormatB — formato B (contrato §1.1)', () => {
  it('aceita o exemplo canônico', () => {
    const res = parseFormatB(canonicalFormatB)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data.riskScore).toBe(62)
      expect(res.data.axis.context.verdict).toBe('ATENCAO')
      expect(res.data.ai_confidence).toBe(0.84)
    }
  })

  it('rejeita riskScore acima de 100', () => {
    const res = parseFormatB({ ...canonicalFormatB, riskScore: 101 })
    expect(res.ok).toBe(false)
  })

  it('rejeita riskScore negativo', () => {
    const res = parseFormatB({ ...canonicalFormatB, riskScore: -1 })
    expect(res.ok).toBe(false)
  })

  it('rejeita riskScore não-inteiro', () => {
    const res = parseFormatB({ ...canonicalFormatB, riskScore: 62.5 })
    expect(res.ok).toBe(false)
  })

  it('rejeita classification fora do enum canônico', () => {
    const res = parseFormatB({ ...canonicalFormatB, classification: 'ALTO_RISCO' })
    expect(res.ok).toBe(false)
  })

  it('rejeita context.verdict inválido (MODERADO não é ContextVerdict — C9)', () => {
    const res = parseFormatB({
      ...canonicalFormatB,
      axis: {
        ...canonicalFormatB.axis,
        context: { ...canonicalFormatB.axis.context, verdict: 'MODERADO' },
      },
    })
    expect(res.ok).toBe(false)
  })

  it('rejeita physical_condition.verdict inválido (ATENCAO não é Classification)', () => {
    const res = parseFormatB({
      ...canonicalFormatB,
      axis: {
        ...canonicalFormatB.axis,
        physical_condition: { ...canonicalFormatB.axis.physical_condition, verdict: 'ATENCAO' },
      },
    })
    expect(res.ok).toBe(false)
  })

  it('rejeita ai_confidence fora de 0–1', () => {
    const res = parseFormatB({ ...canonicalFormatB, ai_confidence: 1.5 })
    expect(res.ok).toBe(false)
  })

  it('rejeita evidence_flags com valor fora do enum', () => {
    const res = parseFormatB({ ...canonicalFormatB, evidence_flags: ['UNKNOWN_FLAG'] })
    expect(res.ok).toBe(false)
  })

  it('rejeita factors[] com código fora do Anexo A da rubrica', () => {
    const res = parseFormatB({
      ...canonicalFormatB,
      axis: {
        ...canonicalFormatB.axis,
        physical_condition: { ...canonicalFormatB.axis.physical_condition, factors: ['nao_existe'] },
      },
    })
    expect(res.ok).toBe(false)
  })

  it('rejeita chave desconhecida (Zod estrito)', () => {
    const res = parseFormatB({ ...canonicalFormatB, extra: true })
    expect(res.ok).toBe(false)
  })

  it('rejeita ausência de campo obrigatório', () => {
    const { recommendation: _rec, ...missingRecommendation } = canonicalFormatB
    expect(parseFormatB(missingRecommendation).ok).toBe(false)
  })
})

/** Exemplo canônico do veredito do perfil (contracts-canonicos §2.1). */
const canonicalProfileVerdict: EquipmentProfileVerdict = {
  asset_score: 55,
  asset_classification: 'MODERADO',
  trend: 'PIORANDO',
  trend_basis: '3 pontos (2025-11, 2026-03, 2026-08)',
  axis_summary: {
    physical_condition: { trend: 'PIORANDO', consistent: true, observations: ['desgaste progressivo na esteira'] },
    operational_compliance: { trend: 'ESTAVEL', consistent: false, observations: ['divergência recorrente em manutenção'] },
    context: { trend: 'ESTAVEL', consistent: true, observations: ['sem agravantes ambientais recorrentes'] },
  },
  compliance: {
    consistent: false,
    consistent_axis: ['physical_condition', 'context'],
    inconsistent_axis: ['operational_compliance'],
    observations: ['divergência checklist×visão em 3 de 5'],
  },
  history_flags: [
    { code: 'DIVERGENCE_RECURRENT', severity: 'CRITICAL', detail: 'divergência checklist×visão em 3 de 5', blocking: true },
  ],
  seal: { eligible: false, reason: 'divergência recorrente', blocking_flags: ['DIVERGENCE_RECURRENT'] },
  recommendation: 'Realizar vistoria corretiva.',
  awaiting_review: false,
  ai_confidence: 0.81,
  needs_human_review: true,
}

describe('parseProfileVerdict — veredito do perfil (contrato §2.1)', () => {
  it('aceita o exemplo canônico', () => {
    const res = parseProfileVerdict(canonicalProfileVerdict)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.data.asset_score).toBe(55)
      expect(res.data.trend).toBe('PIORANDO')
    }
  })

  it('rejeita asset_score fora de 0–100', () => {
    expect(parseProfileVerdict({ ...canonicalProfileVerdict, asset_score: 101 }).ok).toBe(false)
  })

  it('rejeita trend fora do enum canônico', () => {
    expect(parseProfileVerdict({ ...canonicalProfileVerdict, trend: 'INCLINANDO' }).ok).toBe(false)
  })

  it('rejeita history_flags.severity fora do enum', () => {
    const bad = {
      ...canonicalProfileVerdict,
      history_flags: [{ code: 'X', severity: 'FATAL', detail: 'd', blocking: false }],
    }
    expect(parseProfileVerdict(bad).ok).toBe(false)
  })

  it('rejeita chave desconhecida (Zod estrito)', () => {
    expect(parseProfileVerdict({ ...canonicalProfileVerdict, assetScore: 55 }).ok).toBe(false)
  })
})
