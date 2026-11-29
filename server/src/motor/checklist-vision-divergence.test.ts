/**
 * checklist-vision-divergence.test.ts — divergência checklist declarado × veredito do Gemini (S5a, PARTE 2).
 *
 * O backend COMPARA por eixo a resposta binária do checklist com o que o Gemini reportou e
 * materializa a divergência como FATO PRÓPRIO (`checklist_vision_divergence`), separado do texto
 * `divergence[]` do modelo. Prova dura (ADR-0001/0002): o `riskScore`/classificação do Gemini
 * permanecem idênticos com ou sem divergência.
 */
import { describe, expect, it } from 'vitest'

import { analyzeInspection } from './index'
import { detectChecklistVisionDivergence, guardVistoria, resolveChecklistAnswers } from './guardian'
import type { ChecklistAnswerFact } from './guardian'
import { checklistItemsCatalogSeed } from '../lib/checklist-catalog'
import type { FormatB } from './format-b'
import type { GeminiProvider, VistoriaAnalysisResult } from './gemini'
import type { VistoriaPromptInput } from './prompts'

const ALL_ITEM_CODES = checklistItemsCatalogSeed.map((item) => item.itemCode)
const CRITICAL_ITEM_CODE = 'NO_VISIBLE_LEAK' // isCriticalFailure=true no catálogo v1

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFormatB(overrides: Partial<FormatB> = {}): FormatB {
  return {
    riskScore: 22,
    classification: 'BAIXO',
    axis: {
      physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: [] },
      operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: [] },
      context: { verdict: 'NORMAL', factors: ['clima_normal'], observations: [] },
    },
    divergence: [],
    evidence_flags: [],
    ai_confidence: 0.88,
    needs_human_review: false,
    recommendation: 'sem ação',
    ...overrides,
  }
}

/** Formato B com o eixo B (conformidade operacional) em ALTO e score MODERADO aceito pelo guardião. */
function elevatedOperational(): FormatB {
  return makeFormatB({
    riskScore: 62,
    classification: 'MODERADO',
    axis: {
      physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: [] },
      operational_compliance: { verdict: 'ALTO', factors: ['manutencao_atrasada'], observations: [] },
      context: { verdict: 'NORMAL', factors: ['clima_normal'], observations: [] },
    },
    ai_confidence: 0.8,
  })
}

function fakeProvider(raw: FormatB): GeminiProvider {
  const result: VistoriaAnalysisResult = {
    raw,
    text: JSON.stringify(raw),
    finishReason: 'OK',
    model: 'fake-model',
    modelVersion: null,
    mock: true,
  }
  return {
    mock: true,
    analyzeVistoria: async () => result,
    analyzePerfil: async () => {
      throw new Error('analyzePerfil não é exercitado neste teste')
    },
  }
}

function makePromptInput(passed: (code: string) => boolean): VistoriaPromptInput {
  return {
    make: 'John Deere',
    model: '6120J',
    fabricationYear: 2018,
    totalOperatingHours: 1200,
    serialNumber: 'SN-123',
    operationMode: 'CAMPO',
    gps: { lat: -23.5, lng: -46.6, accuracyM: 5 },
    weather: { weather_risk_level: 'NORMAL' },
    telemetry: null,
    checklist: ALL_ITEM_CODES.map((code) => ({ item_code: code, label_pt: code, passed: passed(code) })),
    photos: [
      { slot: 'FRONT_VIEW', present: true },
      { slot: 'LATERAL_VIEW', present: true },
      { slot: 'SERIAL_PLATE', present: true },
    ],
  }
}

const allPassedFacts: ChecklistAnswerFact[] = ALL_ITEM_CODES.map((itemCode) => ({
  itemCode,
  axis: 'OPERATIONAL_COMPLIANCE',
  passed: true,
  isCriticalFailure: itemCode === CRITICAL_ITEM_CODE,
}))

const allPassedAnswers = ALL_ITEM_CODES.map((itemCode) => ({ itemCode, passed: true }))

// ---------------------------------------------------------------------------
// Comparador puro por eixo
// ---------------------------------------------------------------------------

describe('detectChecklistVisionDivergence — comparação por eixo', () => {
  it('sem divergência: checklist todo OK e eixo B BAIXO → nenhum fato', () => {
    expect(detectChecklistVisionDivergence(allPassedFacts, makeFormatB().axis)).toEqual([])
  })

  it('checklist todo OK mas eixo B ALTO → divergência CHECKLIST_OK_VISION_ELEVATED', () => {
    const out = detectChecklistVisionDivergence(allPassedFacts, elevatedOperational().axis)
    expect(out).toHaveLength(1)
    expect(out[0].axis).toBe('OPERATIONAL_COMPLIANCE')
    expect(out[0].kind).toBe('CHECKLIST_OK_VISION_ELEVATED')
  })

  it('falha CRÍTICA declarada mas eixo B BAIXO → divergência CHECKLIST_CRITICAL_FAIL_VISION_LOW', () => {
    const facts: ChecklistAnswerFact[] = allPassedFacts.map((f) =>
      f.itemCode === CRITICAL_ITEM_CODE ? { ...f, passed: false } : f,
    )
    const out = detectChecklistVisionDivergence(facts, makeFormatB().axis)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('CHECKLIST_CRITICAL_FAIL_VISION_LOW')
    expect(out[0].detail).toContain(CRITICAL_ITEM_CODE)
  })

  it('falha NÃO-crítica com eixo B BAIXO NÃO gera divergência (regra conservadora)', () => {
    const facts: ChecklistAnswerFact[] = allPassedFacts.map((f) =>
      f.itemCode === 'DOCS_OK' ? { ...f, passed: false } : f,
    )
    expect(detectChecklistVisionDivergence(facts, makeFormatB().axis)).toEqual([])
  })

  it('eixo físico (A) sintético: todo OK × CRITICO também diverge', () => {
    const facts: ChecklistAnswerFact[] = [{ itemCode: 'X', axis: 'PHYSICAL_CONDITION', passed: true, isCriticalFailure: true }]
    const axis = makeFormatB().axis
    axis.physical_condition = { verdict: 'CRITICO', factors: ['dano_estrutural_critico'], observations: [] }
    const out = detectChecklistVisionDivergence(facts, axis)
    expect(out).toHaveLength(1)
    expect(out[0].axis).toBe('PHYSICAL_CONDITION')
    expect(out[0].kind).toBe('CHECKLIST_OK_VISION_ELEVATED')
  })

  it('sem itens de checklist para um eixo → nenhum fato, mesmo com eixo CRITICO', () => {
    const axis = makeFormatB({
      axis: {
        physical_condition: { verdict: 'BAIXO', factors: ['sem_anomalia_visivel'], observations: [] },
        operational_compliance: { verdict: 'BAIXO', factors: ['checklist_integra'], observations: [] },
        context: { verdict: 'CRITICO', factors: ['clima_critico'], observations: [] },
      },
    }).axis
    expect(detectChecklistVisionDivergence([], axis)).toEqual([])
  })
})

describe('resolveChecklistAnswers', () => {
  it('mapeia itemCode → eixo/criticidade via catálogo canônico', () => {
    const facts = resolveChecklistAnswers([{ itemCode: 'MAINTENANCE_UP_TO_DATE', passed: false }])
    expect(facts).toEqual([
      { itemCode: 'MAINTENANCE_UP_TO_DATE', axis: 'OPERATIONAL_COMPLIANCE', passed: false, isCriticalFailure: true },
    ])
  })

  it('ignora itemCode desconhecido (não inventa eixo)', () => {
    expect(resolveChecklistAnswers([{ itemCode: 'NAO_EXISTE', passed: false }])).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Guardião: a divergência é FATO e força revisão, SEM tocar no score
// ---------------------------------------------------------------------------

describe('guardVistoria — divergência checklist × visão como fato próprio', () => {
  it('sem divergência: review não é forçado e o score do Gemini é preservado', () => {
    const out = guardVistoria({
      raw: makeFormatB(),
      finishReason: 'OK',
      criticalFailuresCount: 0,
      checklist: allPassedAnswers,
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(false)
   expect(out.checklist_vision_divergence).toEqual([])
    expect(out.guardian_verdicts).not.toContain('CHECKLIST_VISION_DIVERGENT')
    expect(out.formatB?.riskScore).toBe(22)
  })

  it('com divergência: review FORÇADO, fato emitido e riskScore/classificação IDÊNTICOS ao Gemini', () => {
    const raw = elevatedOperational()
    const out = guardVistoria({
      raw,
      finishReason: 'OK',
      criticalFailuresCount: 0,
      checklist: allPassedAnswers,
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.checklist_vision_divergence).toHaveLength(1)
   expect(out.checklist_vision_divergence[0].kind).toBe('CHECKLIST_OK_VISION_ELEVATED')
    // O fato entra no CLOB persistido (GUARDIAN_VERDICTS) para auditoria, sem tocar no score.
    expect(out.guardian_verdicts).toContain('CHECKLIST_VISION_DIVERGENT')
    // O score/classificação do modelo permanecem intactos (ADR-0001/0002).
    expect(out.formatB?.riskScore).toBe(raw.riskScore)
    expect(out.formatB?.classification).toBe(raw.classification)
  })

  it('falha crítica declarada × eixo BAIXO: fato emitido e score preservado', () => {
    const raw = makeFormatB() // eixo B BAIXO, score 22
    const out = guardVistoria({
      raw,
      finishReason: 'OK',
      criticalFailuresCount: 0, // isolado: sem CRITICAL_FAILURE por contagem
      checklist: allPassedAnswers.map((a) => (a.itemCode === CRITICAL_ITEM_CODE ? { ...a, passed: false } : a)),
    })
    expect(out.ok).toBe(true)
    expect(out.needs_human_review).toBe(true)
    expect(out.checklist_vision_divergence[0].kind).toBe('CHECKLIST_CRITICAL_FAIL_VISION_LOW')
    expect(out.formatB?.riskScore).toBe(22)
  })
})

// ---------------------------------------------------------------------------
// End-to-end no motor: analyzeInspection (mesmo caminho da pipeline)
// ---------------------------------------------------------------------------

describe('analyzeInspection — divergência no caminho real do motor', () => {
  it('sem divergência: snapshot preserva o score do Gemini', async () => {
    const result = await analyzeInspection({
      inspectionId: 'insp-1',
      options: {
        promptInput: makePromptInput(() => true),
        photos: [],
        criticalFailuresCount: 0,
        provider: fakeProvider(makeFormatB()),
      },
    })
    expect(result.guardian.checklist_vision_divergence).toEqual([])
    expect(result.snapshot?.riskScore).toBe(22)
    expect(result.snapshot?.needsHumanReview).toBe(false)
  })

  it('com divergência: fato emitido, review forçado e riskScore IDÊNTICO ao do Gemini', async () => {
    const raw = elevatedOperational()
    const result = await analyzeInspection({
      inspectionId: 'insp-2',
      options: {
        promptInput: makePromptInput(() => true),
        photos: [],
        criticalFailuresCount: 0,
        provider: fakeProvider(raw),
      },
    })
    expect(result.guardian.ok).toBe(true)
    expect(result.guardian.checklist_vision_divergence).toHaveLength(1)
    expect(result.snapshot?.riskScore).toBe(raw.riskScore)
    expect(result.snapshot?.classification).toBe(raw.classification)
    expect(result.snapshot?.needsHumanReview).toBe(true)
  })
})
