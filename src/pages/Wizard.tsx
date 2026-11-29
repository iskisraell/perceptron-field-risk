/**
 * Wizard.tsx — wizard de vistoria em 4 passos (offline-first), spec UX §2.
 *
 * Passo 1 · Identidade do equipamento + modo + GPS
 * Passo 2 · Checklist binário (catálogo local C6)
 * Passo 3 · 3 fotos (FRONT_VIEW / LATERAL_VIEW / SERIAL_PLATE)
 * Passo 4 · Contexto + revisão offline + consentimento LGPD + submit
 *
 * Regras de contrato:
 * - O frontend envia SOMENTE evidência bruta. Nenhum campo de julgamento de IA
 *   (riskScore/classification/axis/divergence/aiConfidence/…) sai daqui.
 * - A prévia local do score (Passo 4/pós-submit) é indicativa e NUNCA é enviada.
 * - `clientRequestId` (uuidv7) é gerado no Passo 1 e reusado em retries (idempotência).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useUser } from '@clerk/react'
import { apiClient, type Classification, type Equipment, type Farm, type GpsPoint, type OperationMode } from '../lib/api'
import { useFarm } from '../components/shell/FarmContext'
import { classificationColor, classificationLabel, formatDateTime } from '../lib/format'
import { CHECKLIST_ITEMS, answeredCount, criticalFailuresCount, hasCriticalFailure } from '../lib/offline/checklist'
import {
  cacheGet,
  cacheSet,
  deleteEvidence,
  deleteJob,
  discardDraft,
  getDraft,
  getOrCreateDeviceId,
  listDrafts,
  saveDraft,
  saveEvidence,
  type DraftInspection,
  type EvidenceRecord,
  type StoredPhoto,
} from '../lib/offline/queue'
import { enqueueSignUpload, maybeEnqueueSubmit, probeHealth, retryJob, syncAll } from '../lib/offline/sync'
import { uuidv7 } from '../lib/offline/uuidv7'
import { CheckboxItem } from '../components/wizard/CheckboxItem'
import { ConsentCard } from '../components/wizard/ConsentCard'
import { GpsCard } from '../components/wizard/GpsCard'
import { PhotoSlot } from '../components/wizard/PhotoSlot'
import { Stepper } from '../components/wizard/Stepper'
import { useSync } from '../components/wizard/useSync'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Chip } from '../components/ui/Chip'
import { FieldLabel, Input } from '../components/ui/Input'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'
import { WIZARD } from '../lib/copy'
import type { EvidenceSlot } from '../lib/api'

const SLOTS: readonly EvidenceSlot[] = ['FRONT_VIEW', 'LATERAL_VIEW', 'SERIAL_PLATE']

const SLOT_META: Record<EvidenceSlot, { label: string; hint: string }> = {
  FRONT_VIEW: { label: 'Foto frontal', hint: 'Máquina inteira, de frente, com boa iluminação.' },
  LATERAL_VIEW: { label: 'Foto lateral', hint: 'Máquina inteira, de lado.' },
  SERIAL_PLATE: { label: 'Placa do serial', hint: 'Aproxime para ler o número de série.' },
}

const CONSENT_VERSION = '2026-08-v1'

export function Wizard() {
  const { user } = useUser()
  const { currentFarmId, loading: farmLoading } = useFarm()
  const [draft, setDraft] = useState<DraftInspection | null>(null)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)
  const [catalog, setCatalog] = useState<{ equipment: Equipment[]; farms: Farm[]; loaded: boolean }>({
    equipment: [],
    farms: [],
    loaded: false,
  })
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [equipmentQuery, setEquipmentQuery] = useState('')
  const [photoBusy, setPhotoBusy] = useState<Record<EvidenceSlot, boolean>>({
    FRONT_VIEW: false,
    LATERAL_VIEW: false,
    SERIAL_PLATE: false,
  })
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const clientRequestId = draft?.clientRequestId ?? null
  const { online, evidence, jobs, refresh, runSync } = useSync(clientRequestId)

  // -------------------------------------------------------------------------
  // Init: resume rascunho em andamento (ou cria novo) + carrega catálogo.
  // -------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false
    void (async () => {
      await getOrCreateDeviceId()
      const currentUserId = user?.id
      const all = await listDrafts()
      const inProgress = all
        .filter((d) => d.syncState === 'DRAFT')
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      const resume = inProgress.find((d) => currentUserId != null && d.userId === currentUserId)
      const draftToUse = resume ?? createFreshDraft(currentUserId)
      if (!resume) await saveDraft(draftToUse)
      if (cancelled) return
      setDraft(draftToUse)
      await loadCatalog()
      await syncAll(draftToUse.clientRequestId)
      await refresh(draftToUse.clientRequestId)
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pós-submit: mantém o rascunho atualizado (ex.: syncState → SYNCED quando a rede volta).
  useEffect(() => {
    if (!submitted || !clientRequestId) return
    const interval = setInterval(() => {
      void (async () => {
        const latest = await getDraft(clientRequestId)
        if (latest) setDraft(latest)
        await refresh(clientRequestId)
      })()
    }, 3000)
    return () => clearInterval(interval)
  }, [submitted, clientRequestId, refresh])

  // -------------------------------------------------------------------------
  // Catálogo (equipment + farms) — cache-first + refresh online.
  // -------------------------------------------------------------------------
  async function loadCatalog() {
    setCatalogError(null)
    const [cachedEquip, cachedFarms] = await Promise.all([
      cacheGet<Equipment[]>('equipment'),
      cacheGet<Farm[]>('farms'),
    ])
    if (cachedEquip) setCatalog((c) => ({ ...c, equipment: cachedEquip, loaded: true }))
    if (cachedFarms) setCatalog((c) => ({ ...c, farms: cachedFarms, loaded: true }))

    const ok = await probeHealth(3000)
    if (!ok) return
    try {
      const [eqPage, farmPage] = await Promise.all([
        apiClient.equipment.list({ pageSize: 100 }),
        apiClient.farms.list({ pageSize: 100 }),
      ])
      const equipment = eqPage.data
      const farms = farmPage.data
      setCatalog({ equipment, farms, loaded: true })
      await Promise.all([cacheSet('equipment', equipment), cacheSet('farms', farms)])
    } catch {
      setCatalogError('Não foi possível atualizar a frota. Usando dados salvos no aparelho.')
    }
  }

  function createFreshDraft(currentUserId: string | undefined): DraftInspection {
    const now = new Date().toISOString()
    return {
      clientRequestId: uuidv7(),
      userId: currentUserId ?? '',
      equipment: null,
      operationMode: 'CAMPO',
      gps: null,
      gpsWarning: null,
      checklist: {},
      lgpdConsent: false,
      consentVersion: CONSENT_VERSION,
      syncState: 'DRAFT',
      createdAt: now,
      updatedAt: now,
    }
  }

  // -------------------------------------------------------------------------
  // Mutação do rascunho (autosave).
  // -------------------------------------------------------------------------
  const updateDraft = useCallback((patch: Partial<DraftInspection>) => {
    setDraft((current) => {
      if (!current) return current
      const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
      void saveDraft(next)
      return next
    })
  }, [])

  useEffect(() => {
    if (farmLoading || !draft?.equipment || draft.syncState !== 'DRAFT') return
    if (currentFarmId == null || draft.equipment.currentFarmId !== currentFarmId) {
      updateDraft({ equipment: null })
      setStep(1)
    }
  }, [currentFarmId, draft?.equipment, draft?.syncState, farmLoading, updateDraft])

  function goToStep(next: number) {
    if (next >= 1 && next <= 4) setStep(next as 1 | 2 | 3 | 4)
  }

  // -------------------------------------------------------------------------
  // Handlers do Passo 1.
  // -------------------------------------------------------------------------
  function handleSelectEquipment(eq: Equipment) {
    if (!draft) return
    updateDraft({ equipment: eq, operationMode: eq.operationModeDefault ?? draft.operationMode })
  }

  function handleSetMode(mode: OperationMode) {
    updateDraft({ operationMode: mode })
  }

  function handleGps(gps: GpsPoint) {
    updateDraft({ gps, gpsWarning: gps.accuracyM > 100 ? 'IMPRECISE' : null })
  }

  function handleSkipGps() {
    updateDraft({ gps: null, gpsWarning: 'NO_SIGNAL' })
  }

  // -------------------------------------------------------------------------
  // Handlers do Passo 2.
  // -------------------------------------------------------------------------
  function handleChecklistItem(itemCode: string, passed: boolean) {
    if (!draft) return
    updateDraft({ checklist: { ...draft.checklist, [itemCode]: passed } })
  }

  // -------------------------------------------------------------------------
  // Handlers do Passo 3.
  // -------------------------------------------------------------------------
  async function handlePhotoConfirm(slot: EvidenceSlot, photo: StoredPhoto) {
    if (!draft) return
    setPhotoBusy((b) => ({ ...b, [slot]: true }))
    try {
      const localId = `${draft.clientRequestId}:${slot}`
      const existing = evidence.find((e) => e.slot === slot)
      const record: EvidenceRecord = {
        localId,
        clientRequestId: draft.clientRequestId,
        slot,
        photo,
        signKey: existing?.signKey ?? uuidv7(),
        localStatus: 'CAPTURED',
        updatedAt: new Date().toISOString(),
      }
      await saveEvidence(record)
      await enqueueSignUpload(draft.clientRequestId, slot)
      await runSync()
    } finally {
      setPhotoBusy((b) => ({ ...b, [slot]: false }))
      await refresh(draft.clientRequestId)
    }
  }

  async function handlePhotoRetake(slot: EvidenceSlot) {
    if (!draft) return
    const localId = `${draft.clientRequestId}:${slot}`
    await deleteEvidence(localId)
    // Recomeça a cadeia de sincronização do slot.
    const slotJobs = jobs.filter((j) => j.slot === slot)
    for (const j of slotJobs) await deleteJob(j.id)
    await refresh(draft.clientRequestId)
  }

  // -------------------------------------------------------------------------
  // Submit (Passo 4) + descarte.
  // -------------------------------------------------------------------------
  async function handleSubmit() {
    if (!draft) return
    if (draft.lgpdConsent !== true) {
      setSubmitError('Você precisa autorizar o tratamento de dados para concluir a vistoria.')
      return
    }
    if (!draft.equipment) {
      setSubmitError('Selecione um equipamento no passo 1.')
      goToStep(1)
      return
    }
    if (farmLoading || currentFarmId == null || draft.equipment.currentFarmId !== currentFarmId) {
      setSubmitError('Selecione um equipamento da fazenda atual antes de continuar.')
      goToStep(1)
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    try {
      const now = new Date().toISOString()
      const completed: DraftInspection = {
        ...draft,
        occurredAt: now,
        syncState: 'COMPLETED',
        submittedAt: now,
        updatedAt: now,
      }
      await saveDraft(completed)
      setDraft(completed)
      await maybeEnqueueSubmit(completed.clientRequestId)
      await runSync()
      const latest = await getDraft(completed.clientRequestId)
      if (latest) setDraft(latest)
      setSubmitted(true)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Falha ao salvar a vistoria.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDiscard() {
    if (!draft) return
    await discardDraft(draft.clientRequestId)
    const fresh = createFreshDraft(user?.id)
    await saveDraft(fresh)
    setDraft(fresh)
    setStep(1)
    setSubmitted(false)
    setSubmitError(null)
    await refresh(fresh.clientRequestId)
  }

  /** Retry manual de jobs com atenção/falha (spec §1.2). */
  async function handleRetryAll() {
    if (!clientRequestId) return
    const stuck = jobs.filter((j) => j.status === 'NEEDS_ATTENTION' || j.status === 'FAILED')
    for (const j of stuck) await retryJob(j.id)
    await runSync()
    const latest = await getDraft(clientRequestId)
    if (latest) setDraft(latest)
  }

  // -------------------------------------------------------------------------
  // Validações / derived state.
  // -------------------------------------------------------------------------
  const checklistAnswered = draft ? answeredCount(draft.checklist) : 0
  const criticalFailures = draft ? criticalFailuresCount(draft.checklist) : 0
  const hasCritical = draft ? hasCriticalFailure(draft.checklist) : false
  const capturedSlots = evidence.filter((e) => e.photo != null).map((e) => e.slot)
  const canAdvanceStep1 = draft?.equipment != null
  const canAdvanceStep2 = checklistAnswered === CHECKLIST_ITEMS.length
  const canAdvanceStep3 = SLOTS.every((s) => capturedSlots.includes(s))
  const canSubmitStep4 = draft?.lgpdConsent === true && canAdvanceStep3
  const canAdvance =
    step === 1 ? canAdvanceStep1 : step === 2 ? canAdvanceStep2 : step === 3 ? canAdvanceStep3 : canSubmitStep4

  const selectedFarm = useMemo(() => {
    if (!draft?.equipment?.currentFarmId) return null
    return catalog.farms.find((f) => f.id === draft.equipment!.currentFarmId) ?? null
  }, [draft?.equipment, catalog.farms])

  const filteredEquipment = useMemo(() => {
    const q = equipmentQuery.trim().toLowerCase()
    const scopedEquipment = catalog.equipment.filter((eq) => eq.currentFarmId === currentFarmId)
    if (!q) return scopedEquipment
    return scopedEquipment.filter((eq) =>
      `${eq.make} ${eq.model} ${eq.serialNumber ?? ''}`.toLowerCase().includes(q),
    )
  }, [currentFarmId, equipmentQuery, catalog.equipment])

  // -------------------------------------------------------------------------
  // Confirmação pós-submit + prévia local (indicativa, nunca enviada).
  // -------------------------------------------------------------------------
  if (submitted && draft) {
    const preview = localPreview(draft)
    const synced = draft.syncState === 'SYNCED'
    const hasAttention = jobs.some((j) => j.status === 'NEEDS_ATTENTION' || j.status === 'FAILED')
    return (
      <section className="mx-auto max-w-[720px]">
        <Reveal>
          <div className="flex flex-col gap-4">
            <PageHeader
              eyebrow={WIZARD.tituloNova}
              title={synced ? 'Vistoria registrada!' : 'Vistoria salva no aparelho'}
            />
            {synced ? (
              <p className="m-0 text-[15px] text-ink">
                Em análise pela Sompo. A análise pode levar alguns minutos. Você pode fechar o app, avisaremos
                quando o resultado sair.
              </p>
            ) : (
              <p className="m-0 text-[15px] text-ink">
                Enviaremos automaticamente quando houver conexão. Não feche a fila de envio.
              </p>
            )}

            <Card className="p-[18px]">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-[0.12em] text-ink-muted">
                Prévia local do score
              </p>
              <p
                className="mb-1.5 text-[40px] font-extrabold leading-none"
                style={{ color: classificationColor(preview.level) }}
              >
                {preview.label}
              </p>
              <p className="m-0 text-sm text-ink">
                {preview.criticalFailures > 0
                  ? `Prévia local: risco ${preview.label} (${preview.criticalFailures} falha${
                      preview.criticalFailures > 1 ? 's' : ''
                    } crítica${preview.criticalFailures > 1 ? 's' : ''}). `
                  : 'Prévia local calculada no aparelho. '}
                O score final é calculado pela IA da Sompo quando houver conexão e pode ser diferente.
              </p>
            </Card>

            {hasAttention && (
              <div className="rounded-[10px] border border-warning bg-warning-soft p-3" role="alert">
                <Chip tone="amber">Atenção na fila</Chip>
                <p className="m-0 mt-2 text-sm text-warning-dark">Há itens com atenção na fila de envio.</p>
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => void handleRetryAll()}>
                  Tentar novamente
                </Button>
              </div>
            )}

            {draft.occurredAt && (
              <p className="m-0 text-[13.5px] text-ink-muted">
                Vistoria registrada em {formatDateTime(draft.occurredAt)}.
              </p>
            )}

            <Button to="/dashboard" size="lg" className="w-full">
              Voltar ao início
            </Button>
          </div>
        </Reveal>
      </section>
    )
  }

  if (!draft) {
    return <div className="flex min-h-[40vh] items-center justify-center text-ink-muted">Carregando…</div>
  }

  // -------------------------------------------------------------------------
  // Wizard (passos 1–4).
  // -------------------------------------------------------------------------
  return (
    <section className="mx-auto max-w-[720px]">
      <PageHeader
        eyebrow={WIZARD.tituloNova}
        title="Vistoria de campo"
        actions={
          draft.syncState === 'DRAFT' ? (
            <Button variant="ghost" size="sm" onClick={() => void handleDiscard()}>
              Descartar rascunho
            </Button>
          ) : undefined
        }
      />

      <div
        className={`mb-5 flex items-center gap-2 rounded-[10px] border px-4 py-2.5 text-sm font-bold ${
          online === false
            ? 'border-warning bg-warning-soft text-warning-dark'
            : online === true
              ? 'border-line bg-surface-subtle text-success'
              : 'border-line bg-surface-subtle text-ink-muted'
        }`}
        role="status"
      >
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${online === false ? 'bg-warning' : online === true ? 'bg-success' : 'bg-ink-soft'}`}
        />
        <span>{online === null ? 'Verificando conexão…' : online ? WIZARD.online : WIZARD.offline}</span>
      </div>

      <Stepper current={step} />

      <Reveal key={step}>
        {step === 1 && (
          <section className="flex flex-col gap-[18px]" aria-label="Passo 1">
            <h2 className="m-0 text-[22px] font-extrabold tracking-tight text-ink">Identifique o equipamento</h2>

            {catalog.equipment.length === 0 && !catalog.loaded ? (
              <p className="m-0 rounded-[10px] border border-dashed border-line-strong p-3.5 text-sm text-ink-muted">
                Conecte-se uma vez para baixar sua frota.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <FieldLabel label="Equipamento">
                  <Input
                    id="equipment-search"
                    placeholder="Buscar por marca, modelo ou série…"
                    value={equipmentQuery}
                    onChange={(e) => setEquipmentQuery(e.target.value)}
                  />
                </FieldLabel>
                <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                  {filteredEquipment.map((eq) => (
                    <button
                      key={eq.id}
                      type="button"
                      className={`flex min-h-14 flex-col gap-0.5 rounded-[10px] border px-3.5 py-3 text-left transition ${
                        draft?.equipment?.id === eq.id
                          ? 'border-brand bg-brand-soft'
                          : 'border-line bg-surface hover:border-line-strong'
                      }`}
                      onClick={() => handleSelectEquipment(eq)}
                    >
                      <span className="text-base font-bold text-ink">
                        {eq.make} {eq.model}
                      </span>
                      <span className="text-[13px] text-ink-muted">
                        {eq.serialNumber ? `Série ${eq.serialNumber}` : ''}
                        {eq.fabricationYear ? ` · ${eq.fabricationYear}` : ''}
                      </span>
                    </button>
                  ))}
                  {filteredEquipment.length === 0 && (
                    <p className="m-0 rounded-[10px] border border-dashed border-line-strong p-3.5 text-sm text-ink-muted">
                      Nenhum equipamento encontrado.
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                Modo de operação
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className={`flex min-h-16 items-center justify-center gap-2.5 rounded-[10px] border text-base font-bold transition ${
                    draft?.operationMode === 'CAMPO'
                      ? 'border-brand bg-brand-soft text-ink'
                      : 'border-line bg-surface text-ink hover:bg-surface-subtle'
                  }`}
                  onClick={() => handleSetMode('CAMPO')}
                  aria-pressed={draft?.operationMode === 'CAMPO'}
                >
                  <span className="text-[22px] leading-none" aria-hidden="true">
                    &#127806;
                  </span>
                  <span>Campo</span>
                </button>
                <button
                  type="button"
                  className={`flex min-h-16 items-center justify-center gap-2.5 rounded-[10px] border text-base font-bold transition ${
                    draft?.operationMode === 'TRANSPORTE'
                      ? 'border-brand bg-brand-soft text-ink'
                      : 'border-line bg-surface text-ink hover:bg-surface-subtle'
                  }`}
                  onClick={() => handleSetMode('TRANSPORTE')}
                  aria-pressed={draft?.operationMode === 'TRANSPORTE'}
                >
                  <span className="text-[22px] leading-none" aria-hidden="true">
                    &#128666;
                  </span>
                  <span>Transporte</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <GpsCard
                gps={draft?.gps ?? null}
                warning={draft?.gpsWarning}
                onCapture={handleGps}
                onManual={handleGps}
                onSkip={handleSkipGps}
              />
            </div>

            {draft?.gpsWarning === 'IMPRECISE' && (
              <p className="m-0 text-sm text-warning">Localização imprecisa. A vistoria pode passar por revisão manual.</p>
            )}
            {draft?.gpsWarning === 'NO_SIGNAL' && (
              <p className="m-0 text-sm text-warning">Sem sinal de GPS. A vistoria seguirá para revisão de um especialista.</p>
            )}

            {catalogError && (
              <p className="m-0 rounded-[10px] border border-danger bg-danger-soft p-3 text-sm text-danger-dark" role="alert">
                {catalogError}
              </p>
            )}
          </section>
        )}

        {step === 2 && (
          <section className="flex flex-col gap-[18px]" aria-label="Passo 2">
            <h2 className="m-0 text-[22px] font-extrabold tracking-tight text-ink">Checklist de conformidade</h2>
            <p className="m-0 text-[14.5px] text-ink">
              Responda sobre o equipamento hoje. Itens marcados como "Não" podem exigir revisão de um especialista.
            </p>
            <div className="flex flex-col gap-2.5">
              {CHECKLIST_ITEMS.map((item) => (
                <CheckboxItem
                  key={item.itemCode}
                  item={item}
                  value={draft?.checklist[item.itemCode] ?? null}
                  onChange={handleChecklistItem}
                />
              ))}
            </div>
            {hasCritical && (
              <div className="rounded-[10px] border border-danger bg-danger-soft p-3.5 text-sm text-danger" role="alert">
                <p className="m-0">
                  Você marcou uma falha crítica. Esta vistoria passará por revisão de um especialista da Sompo.
                </p>
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section className="flex flex-col gap-[18px]" aria-label="Passo 3">
            <h2 className="m-0 text-[22px] font-extrabold tracking-tight text-ink">Fotos da vistoria</h2>
            <p className="m-0 text-[14.5px] text-ink">
              Tire 3 fotos. Os metadados são removidos automaticamente antes do envio.
            </p>
            <div className="flex flex-col gap-3.5">
              {SLOTS.map((slot) => {
                const ev = evidence.find((e) => e.slot === slot) ?? null
                return (
                  <PhotoSlot
                    key={slot}
                    slot={slot}
                    label={SLOT_META[slot].label}
                    hint={SLOT_META[slot].hint}
                    captured={ev?.photo ?? null}
                    localStatus={ev?.localStatus ?? null}
                    serverStatus={ev?.serverStatus}
                    busy={!!photoBusy[slot]}
                    onConfirm={handlePhotoConfirm}
                    onRetake={handlePhotoRetake}
                  />
                )
              })}
            </div>
          </section>
        )}

        {step === 4 && (
          <section className="flex flex-col gap-[18px]" aria-label="Passo 4">
            <h2 className="m-0 text-[22px] font-extrabold tracking-tight text-ink">Revise e conclua</h2>
            <p className="m-0 text-[14.5px] text-ink">Confira os dados antes de enviar. Você pode voltar e editar.</p>

            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h3 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">Equipamento</h3>
                <button
                  type="button"
                  className="min-h-10 cursor-pointer bg-transparent p-0 text-sm font-bold text-brand"
                  onClick={() => goToStep(1)}
                >
                  Editar
                </button>
              </div>
              <p className="mt-2 text-base text-ink">
                {draft?.equipment ? `${draft.equipment.make} ${draft.equipment.model}` : 'Não selecionado'}
                {selectedFarm ? ` · ${selectedFarm.name}` : ''}
              </p>
            </Card>

            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h3 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Modo de operação
                </h3>
                <button
                  type="button"
                  className="min-h-10 cursor-pointer bg-transparent p-0 text-sm font-bold text-brand"
                  onClick={() => goToStep(1)}
                >
                  Editar
                </button>
              </div>
              <p className="mt-2 text-base text-ink">{draft?.operationMode === 'CAMPO' ? 'Campo' : 'Transporte'}</p>
            </Card>

            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h3 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">Localização</h3>
                <button
                  type="button"
                  className="min-h-10 cursor-pointer bg-transparent p-0 text-sm font-bold text-brand"
                  onClick={() => goToStep(1)}
                >
                  Editar
                </button>
              </div>
              <p className="mt-2 text-base text-ink">
                {draft?.gps
                  ? `Lat ${draft.gps.lat.toFixed(5)} · Lng ${draft.gps.lng.toFixed(5)} · ${draft.gps.accuracyM} m`
                  : draft?.gpsWarning === 'NO_SIGNAL'
                    ? 'Sem sinal de GPS (seguirá para revisão manual)'
                    : 'Nenhuma localização registrada'}
              </p>
            </Card>

            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h3 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">Checklist</h3>
                <button
                  type="button"
                  className="min-h-10 cursor-pointer bg-transparent p-0 text-sm font-bold text-brand"
                  onClick={() => goToStep(2)}
                >
                  Editar
                </button>
              </div>
              <ul className="m-0 mt-2 flex list-none flex-col p-0">
                {CHECKLIST_ITEMS.map((item) => {
                  const value = draft?.checklist[item.itemCode]
                  return (
                    <li
                      key={item.itemCode}
                      className={`flex min-h-11 items-center justify-between gap-2.5 border-b border-line text-[14.5px] last:border-b-0 ${
                        value === false ? 'text-danger' : 'text-ink'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className="font-bold">{value === true ? 'Sim' : value === false ? 'Não' : 'Pendente'}</span>
                    </li>
                  )
                })}
              </ul>
              {criticalFailures > 0 && (
                <p className="mt-2.5 text-[13.5px] text-danger">
                  Falhas críticas: {criticalFailures}. Esta vistoria passará por revisão de um especialista.
                </p>
              )}
            </Card>

            <Card className="p-3.5">
              <div className="flex items-center justify-between gap-2.5">
                <h3 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">Fotos</h3>
                <button
                  type="button"
                  className="min-h-10 cursor-pointer bg-transparent p-0 text-sm font-bold text-brand"
                  onClick={() => goToStep(3)}
                >
                  Editar
                </button>
              </div>
              <ul className="m-0 mt-2 flex list-none flex-col p-0">
                {SLOTS.map((slot) => {
                  const ev = evidence.find((e) => e.slot === slot)
                  return (
                    <li
                      key={slot}
                      className={`flex min-h-11 items-center justify-between gap-2.5 border-b border-line text-[14.5px] last:border-b-0 ${
                        ev?.photo ? 'text-ink' : 'text-danger'
                      }`}
                    >
                      <span>{SLOT_META[slot].label}</span>
                      <span className="font-bold">{ev?.photo ? 'Foto OK' : 'Pendente'}</span>
                    </li>
                  )
                })}
              </ul>
            </Card>

            <ConsentCard accepted={draft?.lgpdConsent === true} onAccept={() => updateDraft({ lgpdConsent: true })} />

            {submitError && (
              <p className="m-0 rounded-[10px] border border-danger bg-danger-soft p-3 text-sm text-danger-dark" role="alert">
                {submitError}
              </p>
            )}

            {online === false && (
              <p className="m-0 rounded-[10px] border border-warning bg-warning-soft p-3 text-sm text-warning-dark">
                Você está offline. A vistoria será salva no aparelho e enviada quando houver conexão.
              </p>
            )}

            {!canAdvanceStep3 && (
              <p className="m-0 rounded-[10px] border border-warning bg-warning-soft p-3 text-sm text-warning-dark">
                Faltam fotos para concluir. Volte ao passo 3 e tire as 3 fotos.
              </p>
            )}
          </section>
        )}
      </Reveal>

      <div className="mt-6 flex items-center gap-3">
        {step > 1 && (
          <Button variant="ghost" onClick={() => goToStep(step - 1)}>
            Voltar
          </Button>
        )}
        <div className="ml-auto">
          {step < 4 ? (
            <Button disabled={!canAdvance} onClick={() => goToStep(step + 1)}>
              Avançar
            </Button>
          ) : (
            <Button disabled={!canSubmitStep4 || submitting} onClick={() => void handleSubmit()}>
              {submitting ? 'Enviando…' : 'Concluir vistoria'}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}

/** Prévia local do score de vistoria — indicativa, calculada só no device (spec §2.4). */
function localPreview(d: DraftInspection): { level: Classification; label: string; criticalFailures: number } {
  const cf = criticalFailuresCount(d.checklist)
  const level: Classification = cf >= 2 ? 'CRITICO' : cf === 1 ? 'ALTO' : 'BAIXO'
  return { level, label: classificationLabel(level), criticalFailures: cf }
}
