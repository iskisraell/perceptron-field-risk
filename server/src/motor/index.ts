/**
 * index.ts — re-exporta o motor do Sompo Field Risk (F1).
 *
 * Coreografia (api-contract §11): o pipeline orquestra os dois estágios:
 *
 *   analyzeInspection:  prompt vistoria → Gemini (formato B) → GUARDIÃO → snapshot draft
 *   recomputeProfile:   janela N (profile.ts) → Gemini (perfil) → GUARDIÃO → verdict draft
 *
 * Fronteira (ADR-0001/0002): o score do Gemini NUNCA é descartado nem alterado aqui — o
 * guardião apenas veta por fato binário (ok=false ⇒ PROCESSING_FAILED sem snapshot) e FORÇA
 * `needs_human_review`. Nenhum peso determinístico compõe score. A persistência (Oracle FR_*)
 * é responsabilidade da camada de dados — este módulo entrega os DRAFTS imutáveis prontos
 * para INSERT (FR_SCORE_SNAPSHOTS / FR_EQUIPMENT_PROFILES), incluindo hash chain (row_hash/prev_hash).
 */

import { configHash, GENERATION_CONFIG, MOTOR_VERSIONS, PROFILE_GENERATION_CONFIG } from './config'
import { computeRowHash } from './hash-chain'
import type { GenerationConfig } from '../types/contracts'
import { resolvePerfilPrompt, resolvePrompt } from './prompts'
import type { PerfilPromptPayload, ResolvedPrompt, VistoriaPromptInput } from './prompts'
import { guardProfile, guardVistoria } from './guardian'
import type { GuardianBinaryFact, GuardianProfileOutput, GuardianVistoriaOutput } from './guardian'
import { buildProfileWindow } from './profile'
import type { ProfileWindowInput, RecomputeReason } from './profile'
import { getMotorProvider } from './gemini'
import type {
  GeminiProvider,
  MockFailure,
  MockPerfilScenario,
  MockVistoriaScenario,
  PerfilAnalysisResult,
  VistoriaAnalysisResult,
  VistoriaPhoto,
} from './gemini'
import type {
  Classification,
  EquipmentProfileVerdict,
  EvidenceFlag,
  FinishReason,
  FormatB,
  FormatBAxis,
  GuardianVerdict,
  PhotoHashes,
  ProfileWindow,
  Trend,
} from '../types/contracts'

// ---------------------------------------------------------------------------
// Snapshot da vistoria — draft imutável pronto para INSERT em `score_snapshots`
// ---------------------------------------------------------------------------

export interface ScoreSnapshotDraft {
  inspectionId: string
  riskScore: number
  classification: Classification
  axisFactors: FormatBAxis
  divergence: string[]
  evidenceFlags: EvidenceFlag[]
  recommendation: string | null
  aiConfidence: number
  needsHumanReview: boolean
  guardianVerdicts: GuardianVerdict[]
  guardianReviewRequired: boolean
  criticalFailuresCount: number
  promptHash: string
  promptVersion: string
  schemaVersion: string
  rubricVersion: string
  generationConfig: GenerationConfig
  photoHashes: PhotoHashes
  configHash: string
  rowHash: string
  prevHash: string | null
}

export interface AnalyzeInspectionOptions {
  promptInput: VistoriaPromptInput
  photos: VistoriaPhoto[]
  /** sha256 por slot (P3/C5) — quem tem os bytes fornece. */
  photoHashes?: PhotoHashes
  /** Falhas críticas DECLARADAS no checklist (is_critical_failure do catálogo). */
  criticalFailuresCount: number
  /** Fatos binários de anti-fraude (phash duplicado, serial não autêntico, GPS divergente). */
  facts?: GuardianBinaryFact[]
  /** row_hash do snapshot anterior do MESMO equipamento (hash chain). */
  prevHash?: string | null
  model?: string
  generationConfig?: GenerationConfig
  mockScenario?: MockVistoriaScenario
  /** Injeta falha no provider mock (testes do veto do guardião). */
  mockFailure?: MockFailure
  provider?: GeminiProvider
}

export interface AnalyzeInspectionResult {
  prompt: ResolvedPrompt
  analysis: VistoriaAnalysisResult
  guardian: GuardianVistoriaOutput
  formatB: FormatB | null
  snapshot: ScoreSnapshotDraft | null
}

// ---------------------------------------------------------------------------
// Perfil do equipamento — draft imutável pronto para INSERT em `equipment_profiles`
// ---------------------------------------------------------------------------

export interface EquipmentProfileDraft {
  equipmentId: string
  recomputeReason: RecomputeReason
  recomputeKey: string
  configHash: string
  profileVersion: string
  window: ProfileWindow
  verdictJson: EquipmentProfileVerdict
  assetScore: number
  assetClassification: Classification
  trend: Trend
  sealEligible: boolean
  aiConfidence: number
  needsHumanReview: boolean
  model: string
  modelVersion: string | null
  finishReason: FinishReason
  rowHash: string
  prevHash: string | null
}

export interface RecomputeProfileOptions {
  windowInput: ProfileWindowInput
  model?: string
  generationConfig?: GenerationConfig
  mockScenario?: MockPerfilScenario
  /** Injeta falha no provider mock (testes do veto do guardião). */
  mockFailure?: MockFailure
  /** row_hash do perfil anterior do MESMO equipamento (hash chain). */
  prevHash?: string | null
  provider?: GeminiProvider
}

export type RecomputeProfileResult =
  | {
      canCompute: false
      reason: string
      windowInput: ProfileWindowInput
    }
  | {
      canCompute: true
      payload: PerfilPromptPayload
      window: ProfileWindow
      recomputeKey: string
      awaitingReview: boolean
      prompt: ResolvedPrompt
      analysis: PerfilAnalysisResult
      guardian: GuardianProfileOutput
      verdict: EquipmentProfileVerdict | null
      profileDraft: EquipmentProfileDraft | null
    }

// ---------------------------------------------------------------------------
// Hash chain (P3/C5) — composição em `./hash-chain` (fonte única com o verificador)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Vistoria
// ---------------------------------------------------------------------------

function buildSnapshotDraft(
  inspectionId: string,
  guardian: GuardianVistoriaOutput,
  prompt: ResolvedPrompt,
  analysis: VistoriaAnalysisResult,
  input: AnalyzeInspectionOptions,
  prevHash: string | null,
): ScoreSnapshotDraft {
  const b = guardian.formatB as FormatB
  const base: Omit<ScoreSnapshotDraft, 'rowHash' | 'prevHash'> = {
    inspectionId,
    riskScore: b.riskScore,
    classification: b.classification,
    axisFactors: b.axis,
    divergence: b.divergence,
    evidenceFlags: b.evidence_flags,
    recommendation: b.recommendation,
    aiConfidence: b.ai_confidence,
    needsHumanReview: guardian.needs_human_review,
    guardianVerdicts: guardian.guardian_verdicts,
    guardianReviewRequired: guardian.needs_human_review,
    criticalFailuresCount: guardian.critical_failures_count,
    promptHash: prompt.promptHash,
    promptVersion: MOTOR_VERSIONS.promptVersion,
    schemaVersion: MOTOR_VERSIONS.schemaVersion,
    rubricVersion: MOTOR_VERSIONS.rubricVersion,
    generationConfig: input.generationConfig ?? GENERATION_CONFIG,
    photoHashes: input.photoHashes ?? { front_view: null, lateral_view: null, serial_plate: null },
    configHash: configHash(),
  }
  return { ...base, prevHash: prevHash ?? null, rowHash: computeRowHash(base) }
}

export interface AnalyzeInspectionParams {
  inspectionId: string
  options: AnalyzeInspectionOptions
}

/**
 * Estágio 1 do motor: Gemini decide o score de vistoria (formato B) e o guardião de fatos
 * valida na borda. Retorna o snapshot draft quando `guardian.ok` (score preservado).
 * Quando `guardian.ok=false`, `snapshot` é `null` → inspeção vai a PROCESSING_FAILED.
 */
export async function analyzeInspection(params: AnalyzeInspectionParams): Promise<AnalyzeInspectionResult> {
  const { inspectionId, options } = params
  const provider = options.provider ?? getMotorProvider()

  const prompt = resolvePrompt(options.promptInput)

  const analysis = await provider.analyzeVistoria({
    prompt,
    promptInput: options.promptInput,
    photos: options.photos,
    model: options.model,
    generationConfig: options.generationConfig,
    mockScenario: options.mockScenario,
    mockFailure: options.mockFailure,
  })

  const guardian = guardVistoria({
    raw: analysis.raw,
    finishReason: analysis.finishReason,
    criticalFailuresCount: options.criticalFailuresCount,
    facts: options.facts,
    // PARTE 2: o checklist binário do operador já chega estruturado no promptInput; o
    // guardião compara por eixo com o veredito do Gemini e materializa a divergência
    // como FATO — sem tocar no riskScore/classificação do modelo.
    checklist: options.promptInput.checklist.map((c) => ({ itemCode: c.item_code, passed: c.passed })),
  })

  const snapshot = guardian.ok ? buildSnapshotDraft(inspectionId, guardian, prompt, analysis, options, options.prevHash ?? null) : null

  return { prompt, analysis, guardian, formatB: guardian.formatB, snapshot }
}

// ---------------------------------------------------------------------------
// Perfil do equipamento
// ---------------------------------------------------------------------------

function buildProfileDraft(
  windowInput: ProfileWindowInput,
  window: ProfileWindow,
  recomputeKey: string,
  guardian: GuardianProfileOutput,
  prompt: ResolvedPrompt,
  analysis: PerfilAnalysisResult,
  options: RecomputeProfileOptions,
  prevHash: string | null,
): EquipmentProfileDraft {
  const verdict = guardian.verdict as EquipmentProfileVerdict
  const base: Omit<EquipmentProfileDraft, 'rowHash' | 'prevHash'> = {
    equipmentId: windowInput.equipment.id,
    recomputeReason: windowInput.reason,
    recomputeKey,
    configHash: configHash(),
    profileVersion: MOTOR_VERSIONS.profileVersion,
    window,
    verdictJson: verdict,
    assetScore: verdict.asset_score,
    assetClassification: verdict.asset_classification,
    trend: verdict.trend,
    sealEligible: verdict.seal.eligible,
    aiConfidence: verdict.ai_confidence,
    needsHumanReview: guardian.needs_human_review,
    model: analysis.model,
    modelVersion: analysis.modelVersion,
    finishReason: analysis.finishReason,
  }
  return { ...base, prevHash: prevHash ?? null, rowHash: computeRowHash(base) }
}

/**
 * Estágio 2 do motor: resolve a janela N (profile.ts) → Gemini consolida o perfil → guardião
 * valida. Quando a janela está vazia (`canCompute=false`), o perfil é inexistente (spec §2.3).
 * Quando `guardian.ok=false`, `profileDraft` é `null` (não materializa perfil malformado).
 */
export async function recomputeProfile(options: RecomputeProfileOptions): Promise<RecomputeProfileResult> {
  const provider = options.provider ?? getMotorProvider()

  const windowResult = buildProfileWindow(options.windowInput)

  if (!windowResult.canCompute || windowResult.payload == null) {
    return {
      canCompute: false,
      reason: windowResult.notComputableReason ?? 'janela vazia',
      windowInput: options.windowInput,
    }
  }

  const { payload, window, recomputeKey, awaitingReview } = windowResult

  const prompt = resolvePerfilPrompt(payload)

  const analysis = await provider.analyzePerfil({
    prompt,
    payload,
    model: options.model,
    generationConfig: options.generationConfig ?? PROFILE_GENERATION_CONFIG,
    mockScenario: options.mockScenario,
    mockFailure: options.mockFailure,
  })

  const guardian = guardProfile({
    raw: analysis.raw,
    finishReason: analysis.finishReason,
    window: {
      included_count: window.included_count,
      min_for_trend: payload.window_policy.min_for_trend,
      min_for_eligibility: payload.window_policy.min_for_eligibility,
    },
    hasLatestPendingReview: payload.latest_pending_review != null,
  })

  const profileDraft = guardian.ok ? buildProfileDraft(options.windowInput, window, recomputeKey, guardian, prompt, analysis, options, options.prevHash ?? null) : null

  return {
    canCompute: true,
    payload,
    window,
    recomputeKey,
    awaitingReview,
    prompt,
    analysis,
    guardian,
    verdict: guardian.verdict,
    profileDraft,
  }
}

// ---------------------------------------------------------------------------
// Re-exportação pública do motor
// ---------------------------------------------------------------------------

export * from './config'
export * from './format-b'
export * from './guardian'
export * from './hash-chain'
export * from './prompts'
export * from './gemini'
export * from './profile'
