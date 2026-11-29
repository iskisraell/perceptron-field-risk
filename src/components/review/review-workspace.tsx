/**
 * review-workspace.tsx — workspace de revisão em 3 passos (protótipo reviewer-flow).
 *
 * Fiel ao protótipo:
 * - Stepper com 3 passos clicáveis (Contexto → Análise da IA → Decisão).
 * - Fotos: rail sticky somente no desktop amplo (248px à esquerda) e faixa
 *   horizontal no compacto/mobile (overflow-x).
 * - Lightbox ao clicar na foto (URL assinada em tela cheia).
 * - Passo 1 Contexto, Passo 2 Análise da IA, Passo 3 Decisão (reusa DecisionPanel).
 *
 * O frontend é consumidor fiel: score, classificação, confiança e divergência
 * vêm do backend (`geminiAnalysis`). A decisão é vinculada à identidade
 * autenticada no servidor (DecisionPanel nunca envia reviewer).
 */

import { Fragment, useEffect, useState } from 'react'
import { classificationColor, classificationLabel, formatDateTime } from '../../lib/format'
import { CHECKLIST_ITEMS } from '../../lib/offline/checklist'
import { REVIEWER } from '../../lib/copy'
import {
  type AxisName,
  type Classification,
  type ContextVerdict,
  type Equipment,
  type EvidenceAsset,
  type EvidenceFlag,
  type EvidenceSlot,
  type GeminiAnalysis,
  type Inspection,
  type PortfolioItem,
  type ReviewerDecisionResponse,
} from '../../lib/api'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon, type IconName } from '../ui/Icon'
import { Reveal } from '../ui/Reveal'
import { ScoreRing } from '../ui/ScoreRing'
import { InspectionStatusBadge } from '../ui/StatusBadge'
import { DecisionPanel } from './decision-panel'
import { DivergenceList } from './divergence-list'
import { criticalFailuresFromChecklist, type TriggerDef } from './triggers'

const SLOT_ORDER: EvidenceSlot[] = ['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE']

const SLOT_LABEL: Record<EvidenceSlot, string> = {
  FRONT_VIEW: 'Foto frontal',
  LATERAL_VIEW: 'Foto lateral',
  SERIAL_PLATE: 'Placa do serial',
}

const AXIS_META: Array<{ key: AxisName; label: string; icon: IconName }> = [
  { key: 'physical_condition', label: 'Condição física', icon: 'build' },
  { key: 'operational_compliance', label: 'Conformidade operacional', icon: 'rule' },
  { key: 'context', label: 'Contexto', icon: 'public' },
]

const CONTEXT_VERDICT_LABEL: Record<ContextVerdict, string> = {
  NORMAL: 'Normal',
  ATENCAO: 'Atenção',
  CRITICO: 'Crítico',
}

const STEP_LABELS = [
  { label: 'Contexto', hint: 'o que veio + declarado', icon: 'fact_check' as IconName },
  { label: 'Análise da IA', hint: 'por que me chamaram', icon: 'psychology' as IconName },
  { label: 'Decisão', hint: 'o desfecho', icon: 'gavel' as IconName },
]

const DETAIL_H = 'mb-2 flex items-center gap-2 text-[12px] font-extrabold uppercase tracking-[0.09em] text-ink-muted'

function verdictLabel(key: AxisName, verdict: string): string {
  if (key === 'context') return CONTEXT_VERDICT_LABEL[verdict as ContextVerdict] ?? verdict
  return classificationLabel(verdict as Classification)
}

function verdictTone(key: AxisName, verdict: string): ChipTone {
  if (key === 'context') {
    switch (verdict) {
      case 'NORMAL':
        return 'green'
      case 'ATENCAO':
        return 'amber'
      default:
        return 'red'
    }
  }
  switch (verdict as Classification) {
    case 'BAIXO':
      return 'green'
    case 'MODERADO':
      return 'amber'
    default:
      return 'red'
  }
}

type PhotoBadgeTone = 'ok' | 'warn' | 'danger' | 'neutral'

interface PhotoBadge {
  label: string
  tone: PhotoBadgeTone
}

const PHOTO_BADGE_TONE: Record<PhotoBadgeTone, string> = {
  ok: 'bg-success-soft text-success-dark',
  warn: 'bg-warning-soft text-warning-dark',
  danger: 'bg-danger-soft text-danger-dark',
  neutral: 'bg-black/60 text-white',
}

/** Status da foto derivado das flags de evidência (contrato) ou do status bruto da evidência. */
function photoBadge(ev: EvidenceAsset, analysis?: GeminiAnalysis): PhotoBadge {
  const flags = analysis?.evidence_flags ?? []
  const slotToFlags: Partial<Record<EvidenceSlot, EvidenceFlag[]>> = {
    FRONT_VIEW: ['PHOTO_QUALITY_POOR_FRONT', 'OBSTRUCTION'],
    LATERAL_VIEW: ['PHOTO_QUALITY_POOR_LATERAL', 'OBSTRUCTION'],
    SERIAL_PLATE: ['PHOTO_QUALITY_POOR_SERIAL', 'SERIAL_ILLEGIBLE'],
  }
  for (const flag of slotToFlags[ev.slot] ?? []) {
    if (!flags.includes(flag)) continue
    if (flag === 'SERIAL_ILLEGIBLE') return { label: 'ilegível', tone: 'danger' }
    if (flag === 'OBSTRUCTION') return { label: 'obstruída', tone: 'warn' }
    return { label: 'qualidade baixa', tone: 'warn' }
  }
  if (flags.includes('PHOTO_MISSING')) return { label: 'ausente', tone: 'danger' }
  switch (ev.status) {
    case 'DONE':
      return { label: 'ok', tone: 'ok' }
    case 'QUEUED':
      return { label: 'na fila', tone: 'neutral' }
    case 'ANALYZING':
      return { label: 'analisando', tone: 'neutral' }
    case 'FAILED':
      return { label: 'falha', tone: 'danger' }
    case 'NEEDS_REVIEW':
      return { label: 'revisar', tone: 'warn' }
    default:
      return { label: 'evidência', tone: 'neutral' }
  }
}

function Lightbox({ url, label, onClose }: { url?: string; label: string; onClose: () => void }) {
  const [failed, setFailed] = useState(false)
  return (
    <div
      className="fixed inset-0 z-[90] grid place-items-center bg-black/80 p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <div className="w-full max-w-[720px]" onClick={(e) => e.stopPropagation()}>
        {url && !failed ? (
          <img
            src={url}
            alt={label}
            onError={() => setFailed(true)}
            className="max-h-[78vh] w-full rounded-[15px] object-contain"
          />
        ) : (
          <div className="grid aspect-[4/3] w-full place-items-center rounded-[15px] bg-surface-subtle px-4 text-center text-ink-muted">
            <span className="text-sm font-bold">{REVIEWER.fotoIndisponivel}</span>
          </div>
        )}
        <p className="mt-3 text-center text-[13px] font-bold text-white">{label}</p>
        <p className="m-0 text-center text-[12px] text-white/75">{REVIEWER.toqueParaFechar}</p>
      </div>
    </div>
  )
}

function PhotoThumb({
  ev,
  url,
  analysis,
  onOpen,
}: {
  ev: EvidenceAsset
  url?: string
  analysis?: GeminiAnalysis
  onOpen: (url: string | undefined, label: string) => void
}) {
  const [failed, setFailed] = useState(false)
  const badge = photoBadge(ev, analysis)
  const label = SLOT_LABEL[ev.slot]
  return (
    <button
      type="button"
      onClick={() => onOpen(url, label)}
      className="group relative block aspect-[4/3] w-full overflow-hidden rounded-[10px] border border-line bg-surface-subtle transition hover:border-line-strong"
      aria-label={`Abrir ${label} em tela cheia`}
    >
      {url && !failed ? (
        <img
          src={url}
          alt={label}
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition group-hover:opacity-90"
        />
      ) : (
        <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11.5px] font-bold leading-snug text-ink-soft">
          {REVIEWER.fotoIndisponivel}
        </span>
      )}
      <span
        className={`absolute right-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide ${PHOTO_BADGE_TONE[badge.tone]}`}
      >
        {badge.label}
      </span>
      <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-sm">
        {label}
      </span>
    </button>
  )
}

export type ReviewWorkspaceMode = 'producer' | 'reviewer'

export interface ReviewWorkspaceProps {
  item: PortfolioItem | null
  /** Identidade do ativo para o modo produtor/deep-link (sem item de portfólio). */
  equipment?: Equipment | null
  inspection: Inspection
  evidenceUrls: Record<string, string>
  triggers: TriggerDef[]
  step: number
  onStepChange: (step: number) => void
  onDecided?: (result: ReviewerDecisionResponse) => void
  onClose: () => void
  /**
   * 'producer' (RURAL_USER dono): espelho sem decisão, selo ou mutação — o stepper
   * fica em 2 passos (Contexto → Análise da IA). 'reviewer' (padrão): fluxo atual
   * de 3 passos com DecisionPanel.
   */
  mode?: ReviewWorkspaceMode
  /** Rótulo do botão de voltar. Default: "Voltar à fila" (revisor). */
  backLabel?: string
}

export function ReviewWorkspace({
  item,
  equipment = null,
  inspection,
  evidenceUrls,
  triggers,
  step,
  onStepChange,
  onDecided,
  onClose,
  mode = 'reviewer',
  backLabel,
}: ReviewWorkspaceProps) {
  const [lightbox, setLightbox] = useState<{ url?: string; label: string } | null>(null)
  const analysis = inspection.geminiAnalysis

  const isProducer = mode === 'producer'
  const steps = isProducer ? STEP_LABELS.slice(0, 2) : STEP_LABELS
  const activeStep = Math.min(step, steps.length - 1)

  const eqMake = equipment?.make ?? item?.equipment?.make ?? null
  const eqModel = equipment?.model ?? item?.equipment?.model ?? null
  const eqSerial = equipment?.serialNumber ?? item?.equipment?.serialMasked ?? null
  const title = eqMake && eqModel ? `${eqMake} ${eqModel}` : 'Vistoria'
  const meta = [
    inspection.occurredAt ? formatDateTime(inspection.occurredAt) : 'Data não informada',
    inspection.operationMode === 'CAMPO' ? 'Campo' : 'Transporte',
    eqSerial ? `Série ${eqSerial}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  // Fecha o lightbox quando a vistoria alvo muda (troca via dropdown mobile).
  useEffect(() => {
    setLightbox(null)
  }, [inspection.id])

  const evidence = [...(inspection.evidence ?? [])].sort(
    (a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot),
  )

  function openPhoto(url: string | undefined, label: string) {
    setLightbox({ url, label })
  }

  return (
    <Card className="flex min-w-0 flex-col gap-4 p-4 sm:p-5 lg:p-6">
      {/* cabeçalho */}
      <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="mb-1 inline-flex items-center gap-1 text-xs font-bold text-ink-muted transition hover:text-ink"
          >
            <Icon name="arrow_back" className="text-[15px]" />
            {backLabel ?? REVIEWER.voltarAFila}
          </button>
          <h2 className="m-0 break-words text-[20px] font-extrabold tracking-tight text-ink">{title}</h2>
          <p className="m-0 break-words text-[12.5px] text-ink-muted">{meta}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:max-w-[290px] sm:justify-end">
          <InspectionStatusBadge status={inspection.status} />
          {analysis?.needs_human_review && <Chip tone="amber">Revisão humana solicitada</Chip>}
        </div>
      </div>

      {/* stepper de passos */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-[15px] border border-line bg-surface p-2.5">
        {steps.map((s, i) => (
          <Fragment key={s.label}>
            {i > 0 && (
              <span
                aria-hidden="true"
                className={`h-0.5 w-3 shrink-0 rounded-full lg:w-6 ${i <= activeStep ? 'bg-brand-site/40' : 'bg-line'}`}
              />
            )}
            <button
              type="button"
              onClick={() => onStepChange(i)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-full px-2 py-1 transition hover:bg-surface-subtle"
              aria-current={i === activeStep ? 'step' : undefined}
            >
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-extrabold transition ${
                  i < activeStep
                    ? 'bg-success-soft text-success-dark'
                    : i === activeStep
                      ? 'bg-brand-site text-white shadow-[0_4px_10px_rgba(223,8,42,0.35)]'
                      : 'bg-gray-100 text-ink-muted'
                }`}
              >
                {i + 1}
              </span>
              <span className="min-w-0 leading-tight">
                <b className={`flex items-center gap-1.5 text-[12.5px] font-extrabold ${i === activeStep ? 'text-ink' : 'text-ink-muted'}`}>
                  <Icon name={s.icon} className="hidden text-[15px] sm:inline" />
                  <span className="truncate">{s.label}</span>
                </b>
                <span className="hidden text-[10.5px] font-bold text-ink-soft xl:block">{s.hint}</span>
              </span>
            </button>
          </Fragment>
        ))}
      </div>

      {/* corpo: fotos (sempre) + painel do passo */}
      <div className="grid min-w-0 gap-4 2xl:grid-cols-[248px_minmax(0,1fr)] 2xl:items-start">
        {/* rail de fotos (desktop) */}
        <div className="sticky top-20 hidden flex-col gap-2.5 2xl:flex" aria-label="Evidências fotográficas">
          <div className="flex items-center justify-between px-1 text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <Icon name="photo_library" className="text-[16px] text-brand-site" />
              Evidências
            </span>
            <span className="tabular-nums text-ink-soft">{evidence.length}</span>
          </div>
          {evidence.length === 0 ? (
            <p className="m-0 rounded-[10px] border border-dashed border-line bg-surface-subtle px-3 py-4 text-center text-[12.5px] text-ink-muted">
              {REVIEWER.semEvidencias}
            </p>
          ) : (
            evidence.map((ev) => (
              <PhotoThumb key={ev.id} ev={ev} url={evidenceUrls[ev.id]} analysis={analysis} onOpen={openPhoto} />
            ))
          )}
        </div>

        {/* faixa de fotos (mobile) */}
        <div className="sticky top-[52px] z-30 -mx-4 flex gap-2 overflow-x-auto bg-surface px-4 pb-1 pt-1 md:top-16 2xl:hidden" aria-label="Evidências fotográficas">
          {evidence.length === 0 ? (
            <p className="m-0 shrink-0 rounded-[10px] border border-dashed border-line bg-surface-subtle px-3 py-4 text-center text-[12px] text-ink-muted">
              {REVIEWER.semEvidencias}
            </p>
          ) : (
            evidence.map((ev) => (
              <div key={ev.id} className="w-[104px] shrink-0 sm:w-[132px]">
                <PhotoThumb ev={ev} url={evidenceUrls[ev.id]} analysis={analysis} onOpen={openPhoto} />
              </div>
            ))
          )}
        </div>

        {/* painel do passo */}
        <div className="@container min-w-0 overflow-hidden">
          {activeStep === 0 && (
            <Reveal key="contexto" className="flex flex-col gap-4">
              <ContextoStep inspection={inspection} triggers={triggers} analysis={analysis} />
            </Reveal>
          )}
          {activeStep === 1 && (
            <Reveal key="analise" className="flex flex-col gap-4">
              <AnaliseStep analysis={analysis} />
            </Reveal>
          )}
          {activeStep === 2 && !isProducer && onDecided && (
            <Reveal key="decisao" className="flex flex-col gap-4">
              <div id="review-decision" className="flex flex-col gap-4">
                <DecisionPanel inspection={inspection} evidence={inspection.evidence ?? []} onDecided={onDecided} />
              </div>
            </Reveal>
          )}
        </div>
      </div>

      {lightbox && (
        <Lightbox url={lightbox.url} label={lightbox.label} onClose={() => setLightbox(null)} />
      )}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Passo 1 — Contexto
// ---------------------------------------------------------------------------

function ContextoStep({
  inspection,
  triggers,
  analysis,
}: {
  inspection: Inspection
  triggers: TriggerDef[]
  analysis?: GeminiAnalysis
}) {
  const criticalFailures = criticalFailuresFromChecklist(inspection.checklist)
  const checklistRows = CHECKLIST_ITEMS.map((item) => {
    const entry = inspection.checklist?.find((c) => c.itemCode === item.itemCode)
    if (!entry) return null
    return {
      itemCode: item.itemCode,
      label: item.label,
      passed: entry.passed,
      isCritical: item.isCriticalFailure,
      critical: item.isCriticalFailure && !entry.passed,
    }
  }).filter((row): row is NonNullable<typeof row> => row !== null)

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className={DETAIL_H}>
          <Icon name="flag" className="text-[16px] text-brand-site" />
          {REVIEWER.motivos}
        </h3>
        {triggers.length > 0 ? (
          <DivergenceList triggers={triggers} />
        ) : (
          <p className="m-0 text-[13.5px] text-ink-muted">{REVIEWER.semGatilho}</p>
        )}
      </div>

      {analysis && analysis.divergence.length > 0 ? (
        <div className="flex gap-2.5 rounded-[15px] border border-danger/30 bg-danger-soft px-3.5 py-3 text-[13.5px] leading-[1.55] text-danger-dark">
          <Icon name="warning" className="mt-0.5 shrink-0 text-[17px]" />
          <span className="min-w-0 break-words">
            <b>{REVIEWER.oQueSalta}:</b> {analysis.divergence.join('. ')}
          </span>
        </div>
      ) : (
        <div className="flex gap-2.5 rounded-[15px] border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-[1.55] text-ink-muted">
          <Icon name="info" className="mt-0.5 shrink-0 text-[17px]" />
          <span className="min-w-0 break-words">
            <b>{REVIEWER.oQueSalta}:</b> {REVIEWER.semDivergencia}
          </span>
        </div>
      )}

      <div>
        <h3 className={DETAIL_H}>
          <Icon name="assignment" className="text-[16px] text-brand-site" />
          {REVIEWER.declarado}
        </h3>
        {checklistRows.length === 0 ? (
          <p className="m-0 rounded-[10px] border border-dashed border-line bg-surface-subtle px-4 py-3 text-[13.5px] text-ink-muted">
            {REVIEWER.checklistVazio}
          </p>
        ) : (
          <div className="overflow-hidden rounded-[10px] border border-line">
            {checklistRows.map((row) => (
              <div
                key={row.itemCode}
                className={`flex min-h-11 items-center gap-2.5 px-3.5 py-2 text-[13.5px] ${
                  row.critical ? 'bg-danger-soft' : 'bg-surface odd:bg-surface-subtle'
                }`}
              >
                <span className="min-w-0 flex-1 break-words font-bold text-ink">{row.label}</span>
                {row.isCritical && <Chip tone="red" className="shrink-0">Falha crítica</Chip>}
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide ${
                    row.passed ? 'bg-success-soft text-success-dark' : 'bg-danger-soft text-danger-dark'
                  }`}
                >
                  {row.passed ? 'Sim' : 'Não'}
                </span>
              </div>
            ))}
          </div>
        )}
        {criticalFailures >= 1 && (
          <p className="m-0 mt-2 rounded-[10px] border border-warning bg-warning-soft px-3.5 py-2.5 text-[13.5px] text-warning-dark">
            {REVIEWER.falhaCritica}
          </p>
        )}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Passo 2 — Análise da IA
// ---------------------------------------------------------------------------

function AnaliseStep({ analysis }: { analysis?: GeminiAnalysis }) {
  if (!analysis) {
    return (
      <section className="flex flex-col gap-3">
        <div className="flex gap-2.5 rounded-[15px] border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] text-ink-muted">
          <Icon name="info" className="mt-0.5 shrink-0 text-[17px]" />
          <span>{REVIEWER.semAnalise}</span>
        </div>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="rounded-[15px] border border-line bg-gradient-to-br from-surface to-brand-soft p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4 sm:gap-5">
          <ScoreRing
            score={analysis.riskScore}
            caption={classificationLabel(analysis.classification)}
            size={124}
          />
          <div className="min-w-[150px] flex-1">
            <div className="flex items-center gap-2">
              <Icon name="analytics" className="text-[18px] text-brand-site" />
              <span className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">Resumo da análise</span>
            </div>
            <p
              className="m-0 mt-1 text-[18px] font-extrabold"
              style={{ color: classificationColor(analysis.classification) }}
            >
              {classificationLabel(analysis.classification)}
            </p>
            <p className="m-0 text-[13px] text-ink-muted">Score de risco calculado pelo modelo</p>
            {analysis.needs_human_review && (
              <Chip tone="amber" className="mt-2">
                Revisão humana solicitada
              </Chip>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 @md:grid-cols-3">
        <div className="min-w-0 rounded-[10px] border border-line bg-surface/80 px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
            <Icon name="verified_user" className="text-[15px] text-success-dark" />
            Confiança
          </span>
          <b className="mt-0.5 block text-[15px] tabular-nums text-ink">
            {Math.round(analysis.ai_confidence * 100)}%
            {analysis.ai_confidence < 0.6 ? <span className="ml-1 text-[11px] font-bold text-warning-dark">baixa</span> : null}
          </b>
        </div>
        <div className="min-w-0 rounded-[10px] border border-line bg-surface/80 px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
            <Icon name="priority_high" className="text-[15px] text-warning-dark" />
            Divergências
          </span>
          <b className="mt-0.5 block text-[15px] tabular-nums text-ink">{analysis.divergence.length}</b>
        </div>
        <div className="col-span-2 min-w-0 rounded-[10px] border border-line bg-surface/80 px-3 py-2.5 @md:col-span-1">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
            <Icon name="fact_check" className="text-[15px] text-brand-site" />
            Status
          </span>
          <b className="mt-0.5 block truncate text-[15px] text-ink">
            {analysis.needs_human_review ? 'Revisão humana' : 'Análise concluída'}
          </b>
        </div>
      </div>
      </div>

      <div>
        <h3 className={DETAIL_H}>{REVIEWER.oQueAIApontuou}</h3>
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @xl:grid-cols-3">
          {AXIS_META.map(({ key, label, icon }) => {
            const axis = analysis.axis[key]
            if (!axis) return null
            return (
              <div key={key} className="min-w-0 rounded-[10px] border border-line bg-surface p-3.5">
                <div className="mb-2 flex min-w-0 flex-wrap items-start gap-2">
                  <h4 className="flex min-w-0 flex-1 items-start gap-1.5 break-words text-[13.5px] font-extrabold leading-snug text-ink">
                    <Icon name={icon} className="mt-0.5 shrink-0 text-[16px] text-ink-soft" />
                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">{label}</span>
                  </h4>
                  <Chip tone={verdictTone(key, axis.verdict)} className="shrink-0 px-2 text-[11px]">
                    {verdictLabel(key, axis.verdict)}
                  </Chip>
                </div>
                {axis.factors.length > 0 && (
                  <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px] leading-[1.45] text-ink">
                    {axis.factors.map((f, i) => (
                      <li key={i} className="break-words [overflow-wrap:anywhere]">· {f}</li>
                    ))}
                  </ul>
                )}
                {axis.observations.length > 0 && (
                  <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0 text-[13px] leading-[1.45] text-ink-muted">
                    {axis.observations.map((o, i) => (
                      <li key={i} className="break-words [overflow-wrap:anywhere]">{o}</li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {analysis.recommendation && (
        <div className="flex gap-2.5 rounded-[15px] border border-line bg-surface-subtle px-3.5 py-3 text-[13.5px] leading-[1.55] text-ink-muted">
          <Icon name="check_circle" className="mt-0.5 shrink-0 text-[17px]" />
          <span className="min-w-0 break-words">
            <b>{REVIEWER.recomendacao}:</b> {analysis.recommendation}
          </span>
        </div>
      )}
    </section>
  )
}
