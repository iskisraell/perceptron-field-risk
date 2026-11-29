/**
 * guardian.test.ts — o GUARDIÃO DE FATOS (F2).
 *
 * Fonte: `contracts-canonicos.md` §1.5 (gate C7) e `rubric-vistoria.md` §5/§6/§7.
 * Os gatilhos binários de revisão humana e os vetos de sanidade são FATOS, nunca
 * pesos. O score do Gemini é SEMPRE preservado no output aceito.
 *
 * Casos usados do golden set: `rubric-test-cases.md` (C1, C2, C3, C4, C6, C10, C11).
 */
import { describe, expect, it } from 'vitest'

import { guardProfile, guardVistoria } from './guardian'
import type { FormatB, EquipmentProfileVerdict } from './format-b'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Formato B válido default — base para os cenários (valores DENTRO das faixas do golden set). */
function makeFormatB(overrides: Partial<FormatB> = {}): FormatB {
  return {
    riskScore: 62,
    classification: 'MODERADO',
    axis: {
      physical_condition: {
        verdict: 'MODERADO',
        factors: ['desgaste_moderado'],
        observations: ['desgaste em esteira (observado)'],
      },
      operational_compliance: {
        verdict: 'MODERADO',
        factors: ['manutencao_atrasada'],
        observations: ['manutenção atrasada (declarado)'],
      },
      context: {
        verdict: 'NORMAL',
        factors: ['clima_normal', 'modo_campo'],
        observations: ['sem agravantes'],
      },
    },
    divergence: [],
    evidence_flags: [],
    ai_confidence: 0.84,
    needs_human_review: false,
    recommendation: 'Recomendação do modelo.',
    ...overrides,
  }
}

/** Veredito do perfil válido default. */
function makeVerdict(overrides: Partial<EquipmentProfileVerdict> = {}): EquipmentProfileVerdict {
  return {
    asset_score: 55,
    asset_classification: 'MODERADO',
    trend: 'ESTAVEL',
    trend_basis: '2 pontos',
    axis_summary: {
      physical_condition: { trend: 'ESTAVEL', consistent: true, observations: [] },
      operational_compliance: { trend: 'ESTAVEL', consistent: true, observations: [] },
      context: { trend: 'ESTAVEL', consistent: true, observations: [] },
    },
    compliance: {
      consistent: true,
      consistent_axis: ['physical_condition', 'operational_compliance', 'context'],
      inconsistent_axis: [],
      observations: [],
    },
    history_flags: [],
    seal: { eligible: false, reason: 'sem base', blocking_flags: [] },
    recommendation: 'Manter acompanhamento.',
    awaiting_review: false,
    ai_confidence: 0.81,
    needs_human_review: false,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Gate de revisão — gatilhos binários (C7)
// ---------------------------------------------------------------------------

describe('guardVistoria — gate de revisão por fatos binários (C7)', () => {
  it('C1 (caso feliz): sem divergência, confiança alta, sem falha crítica → aceita, SEM review, score preservado', () => {
    const out = guardVistoria({
      raw: makeFormatB({ riskScore: 22, classification: 'BAIXO', ai_confidence: 0.88 }),
      finishReason: 'OK',
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(false)
    expect(out.guardian_verdicts).toEqual([])
    expect(out.formatB?.riskScore).toBe(22)
  })

  it('C2: falha crítica declarada (criticalFailuresCount>=1) FORÇA review (CRITICAL_FAILURE); score 62 preservado', () => {
    const raw = makeFormatB({
      riskScore: 62,
      classification: 'MODERADO',
      ai_confidence: 0.62,
      divergence: [
        'checklist declara vazamento crítico, mas nenhuma das 3 fotos mostra mancha, gotejamento ou película oleosa',
      ],
      evidence_flags: ['LOW_CONFIDENCE'],
      axis: {
        physical_condition: {
          verdict: 'BAIXO',
          factors: ['sem_anomalia_visivel'],
          observations: ['nenhuma mancha de óleo visível nas fotos (observado)'],
        },
        operational_compliance: {
          verdict: 'ALTO',
          factors: ['falha_critica_declarada'],
          observations: ['vazamento declarado como FALHA (declarado)'],
        },
        context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK', criticalFailuresCount: 1 })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.guardian_verdicts).toContain('CRITICAL_FAILURE')
    expect(out.formatB?.riskScore).toBe(62)
    expect(out.critical_failures_count).toBe(1)
  })

  it('C3: divergence[] não-vazio FORÇA review (mesmo sem falha crítica)', () => {
    const raw = makeFormatB({
      riskScore: 66,
      classification: 'MODERADO',
      ai_confidence: 0.78,
      divergence: ['checklist declara sem vazamento, mas a imagem frontal mostra vazamento ativo de óleo'],
      axis: {
        physical_condition: { verdict: 'ALTO', factors: ['vazamento_ativo'], observations: ['vazamento ativo (observado)'] },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['declaração OK (declarado)'] },
        context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.formatB?.riskScore).toBe(66)
  })

  it('C4: ai_confidence < 0.60 FORÇA review (LOW_EVIDENCE_CONFIDENCE); score BAIXO preservado', () => {
    const raw = makeFormatB({
      riskScore: 20,
      classification: 'BAIXO',
      ai_confidence: 0.48,
      evidence_flags: ['PHOTO_QUALITY_POOR_FRONT', 'SERIAL_ILLEGIBLE'],
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.guardian_verdicts).toContain('LOW_EVIDENCE_CONFIDENCE')
    expect(out.formatB?.riskScore).toBe(20)
  })

  it('C10: riskScore >= 70 FORÇA review; score 82 preservado (eixo A CRITICO aceito)', () => {
    const raw = makeFormatB({
      riskScore: 82,
      classification: 'ALTO',
      ai_confidence: 0.78,
      divergence: ['checklist declara OK, mas a imagem frontal mostra corrosão estrutural'],
      axis: {
        physical_condition: {
          verdict: 'CRITICO',
          factors: ['corrosao_estrutural', 'dano_estrutural_critico'],
          observations: ['corrosão estrutural com perda de seção (observado)'],
        },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['declaração OK (declarado)'] },
        context: { verdict: 'NORMAL', factors: ['clima_normal', 'modo_campo'], observations: ['sem agravantes'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.formatB?.riskScore).toBe(82)
  })

  it('C6: eixo C CRITICO com score >= 50 NÃO veta (invariante respeitada); sem gatilho extra, SEM review', () => {
    const raw = makeFormatB({
      riskScore: 62,
      classification: 'MODERADO',
      ai_confidence: 0.78,
      axis: {
        physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['x'] },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['x'] },
        context: { verdict: 'CRITICO', factors: ['clima_critico', 'risco_inundacao'], observations: ['tempestade'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(false)
  })

  it('C11: fato binário de anti-fraude (SERIAL_MISMATCH) FORÇA review; score BAIXO preservado (o modelo não é o gate)', () => {
    const raw = makeFormatB({ riskScore: 18, classification: 'BAIXO', ai_confidence: 0.85 })
    const out = guardVistoria({
      raw,
      finishReason: 'OK',
      facts: [{ type: 'SERIAL_MISMATCH', detail: 'serial do sidecar diverge do declarado' }],
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.guardian_verdicts).toContain('SERIAL_MISMATCH')
    expect(out.formatB?.riskScore).toBe(18)
  })

  it('threshold custom (config-driven): ai_confidence 0.65 dispara com threshold 0.70 mas não com o default 0.60', () => {
    const raw = makeFormatB({ ai_confidence: 0.65 })
    expect(guardVistoria({ raw, finishReason: 'OK' }).needs_human_review).toBe(false)
    expect(guardVistoria({ raw, finishReason: 'OK', threshold: 0.7 }).needs_human_review).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Invariantes semânticas (rubric-vistoria §4.2) — violação é VETO
// ---------------------------------------------------------------------------

describe('guardVistoria — invariantes semânticas (rubric §4.2)', () => {
  it('eixo A CRITICO com riskScore < 70 → veto (PROCESSING_FAILED)', () => {
    const raw = makeFormatB({
      riskScore: 60,
      classification: 'MODERADO',
      axis: {
        physical_condition: { verdict: 'CRITICO', factors: ['dano_estrutural_critico'], observations: ['x'] },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['x'] },
        context: { verdict: 'NORMAL', factors: ['clima_normal'], observations: ['x'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('CRITICO')
  })

  it('eixo B CRITICO com riskScore < 70 → veto', () => {
    const raw = makeFormatB({
      riskScore: 60,
      classification: 'MODERADO',
      axis: {
        physical_condition: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['x'] },
        operational_compliance: { verdict: 'CRITICO', factors: ['falha_critica_declarada'], observations: ['x'] },
        context: { verdict: 'NORMAL', factors: ['clima_normal'], observations: ['x'] },
      },
    })
    expect(guardVistoria({ raw, finishReason: 'OK' }).ok).toBe(false)
  })

  it('eixo C CRITICO com riskScore < 50 → veto', () => {
    const raw = makeFormatB({
      riskScore: 40,
      classification: 'BAIXO',
      axis: {
        physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: ['x'] },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: ['x'] },
        context: { verdict: 'CRITICO', factors: ['clima_critico'], observations: ['x'] },
      },
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('CRITICO')
  })

  it('nenhum eixo A/B pior que MODERADO com riskScore >= 70 → veto', () => {
    const raw = makeFormatB({
      riskScore: 75,
      classification: 'ALTO',
      axis: {
        physical_condition: { verdict: 'MODERADO', factors: ['desgaste_moderado'], observations: ['x'] },
        operational_compliance: { verdict: 'MODERADO', factors: ['manutencao_atrasada'], observations: ['x'] },
        context: { verdict: 'NORMAL', factors: ['clima_normal'], observations: ['x'] },
      },
    })
    expect(guardVistoria({ raw, finishReason: 'OK' }).ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Sanidade (fatos binários) — formato B
// ---------------------------------------------------------------------------

describe('guardVistoria — sanidade', () => {
  it('finishReason != OK → veto (sem snapshot)', () => {
    const out = guardVistoria({ raw: makeFormatB(), finishReason: 'MAX_TOKENS' })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('finishReason')
  })

  it('classificação inconsistente com o riskScore → veto', () => {
    const out = guardVistoria({ raw: makeFormatB({ riskScore: 62, classification: 'BAIXO' }), finishReason: 'OK' })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('classification')
    expect(out.reasons[0]).toContain('inconsistente')
  })

  it('formato B malformado (fora do schema) → veto SEM formato', () => {
    const out = guardVistoria({ raw: { riskScore: 'não-numérico' }, finishReason: 'OK' })
    expect(out.ok).toBe(false)
    expect(out.formatB).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Score do Gemini NUNCA alterado pelo guardião
// ---------------------------------------------------------------------------

describe('guardVistoria — o score do Gemini nunca é alterado', () => {
  it('preserva riskScore/classification do modelo mesmo quando FORÇA review', () => {
    const raw = makeFormatB({
      riskScore: 66,
      classification: 'MODERADO',
      ai_confidence: 0.78,
      divergence: ['divergência por inconclusão'],
    })
    const out = guardVistoria({ raw, finishReason: 'OK' })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true) // divergence[] não-vazio
    expect(out.formatB?.riskScore).toBe(66)
    expect(out.formatB?.classification).toBe('MODERADO')
    expect(out.formatB?.ai_confidence).toBe(0.78)
  })
})

// ---------------------------------------------------------------------------
// Perfil do equipamento — vetoes binários (perfil-equipamento.md §4.2)
// ---------------------------------------------------------------------------

describe('guardProfile — vetoes binários do perfil', () => {
  const window2 = { included_count: 2, min_for_trend: 2, min_for_eligibility: 2 }

  it('veredito válido com janela suficiente → aceita, sem review forçado', () => {
    const out = guardProfile({ raw: makeVerdict(), finishReason: 'OK', window: window2, hasLatestPendingReview: false })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(false)
  })

  it('trend != INSUFICIENTE com janela de 1 ponto → veto (fato derivado)', () => {
    const out = guardProfile({
      raw: makeVerdict({ trend: 'PIORANDO', trend_basis: '1 ponto' }),
      finishReason: 'OK',
      window: { included_count: 1, min_for_trend: 2, min_for_eligibility: 2 },
      hasLatestPendingReview: false,
    })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('trend')
  })

  it('seal.eligible=true com history_flags bloqueante → veto (auto-contradição)', () => {
    const out = guardProfile({
      raw: makeVerdict({
        seal: { eligible: true, reason: 'x', blocking_flags: ['DIVERGENCE_RECURRENT'] },
        history_flags: [{ code: 'DIVERGENCE_RECURRENT', severity: 'CRITICAL', detail: 'd', blocking: true }],
      }),
      finishReason: 'OK',
      window: window2,
      hasLatestPendingReview: false,
    })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('contradiz')
  })

  it('seal.eligible=true com janela < MIN_FOR_ELIGIBILITY → veto', () => {
    // Janela onde a tendência está satisfeita (2 >= min_for_trend 1) mas a
    // elegibilidade NÃO (2 < min_for_eligibility 3) — isola o veto de elegibilidade.
    const out = guardProfile({
      raw: makeVerdict({ seal: { eligible: true, reason: 'x', blocking_flags: [] } }),
      finishReason: 'OK',
      window: { included_count: 2, min_for_trend: 1, min_for_eligibility: 3 },
      hasLatestPendingReview: false,
    })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('seal.eligible=true')
    expect(out.reasons[0]).toContain('vistorias')
  })

  it('awaiting_review=true sem latest_pending_review no payload → veto (fato ausente)', () => {
    const out = guardProfile({
      raw: makeVerdict({ awaiting_review: true }),
      finishReason: 'OK',
      window: window2,
      hasLatestPendingReview: false,
    })
    expect(out.ok).toBe(false)
    expect(out.reasons[0]).toContain('awaiting_review')
  })

  it('ai_confidence < threshold → FORÇA review (preserva o veredito)', () => {
    const out = guardProfile({
      raw: makeVerdict({ ai_confidence: 0.4 }),
      finishReason: 'OK',
      window: window2,
      hasLatestPendingReview: false,
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.verdict?.asset_score).toBe(55)
  })
})
