/**
 * Dossier.tsx - Dossiê de Saúde público via QR (spec UX §7 / api-contract §10.6).
 *
 * Página pública, SEM conta e SEM Clerk. Consome `GET /api/public/dossiers/:token`
 * (DTO LGPD-filtrado C13): make, model, fabricationYear, totalOperatingHours,
 * profile.assetScore/assetClassification/trend e seal {status, validUntil, reason}.
 *
 * LGPD estrito: NUNCA exibe serial (nem mascarado), cidade/região, GPS, nome de
 * operador ou fotos com identificação. O DTO já não traz esses campos, e a UI
 * não os inventa. 404 é genérico ("Documento não encontrado.") sem revelar se o
 * token existe (api-contract §10.6). Estado: carregando / válido / não-encontrado /
 * rate-limited / erro.
 */

import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import {
  apiClient,
  isApiError,
  type Classification,
  type DossierPublic,
} from '../lib/api'
import { classificationLabel, formatDate, formatScore } from '../lib/format'
import { DOSSIER, SEAL_CARD } from '../lib/copy'
import { applyPublicTheme } from '../lib/public-theme'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Chip, type ChipTone } from '../components/ui/Chip'
import { Icon } from '../components/ui/Icon'
import { Reveal } from '../components/ui/Reveal'
import { ScoreRing } from '../components/ui/ScoreRing'
import { ScoreSparkline } from '../components/ui/score-sparkline'
import { SealMark } from '../components/ui/SealMark'
import { SealStatusBadge } from '../components/ui/StatusBadge'
import { TrendBadge } from '../components/ui/TrendBadge'
import { InspectionHeatmap } from '../components/dossier/inspection-heatmap'
import { MetaGrid } from '../components/dossier/meta-grid'
import { sealReasonLabel } from '../components/dossier/seal-badge'
import { DossierQrCode } from '../components/dossier/qr-code'
import { SealCard, dossierUrlForToken } from '../components/dossier/seal-card'

/** Origem da API (espelho de `src/lib/api.ts`; usado só no CTA de verificação da assinatura). */
const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:4000'

/**
 * Estado da verificação da assinatura do selo (D5). A UI só afirma disponibilidade
 * quando a API publica ao menos uma chave em `GET /api/public-key`.
 * - checking: consulta em andamento; nada é afirmado sobre autenticidade.
 * - available: chave pública publicada; o CTA aponta para o endpoint real.
 * - unavailable: sem chave, erro de rede ou resposta inválida; a UI não afirma autenticidade.
 */
type SignatureAvailability = 'checking' | 'available' | 'unavailable'

/** Consulta a chave pública uma vez por montagem. Falha de rede vira `unavailable` sem quebrar a página. */
function useSignatureAvailability(): SignatureAvailability {
  const [availability, setAvailability] = useState<SignatureAvailability>('checking')

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    fetch(`${API_BASE_URL}/api/public-key`, { signal: controller.signal })
      .then((res) =>
        res.ok ? (res.json() as Promise<{ keys?: unknown }>) : Promise.reject(new Error(String(res.status))),
      )
      .then((body) => {
        if (cancelled) return
        const keys = body?.keys
        setAvailability(Array.isArray(keys) && keys.length > 0 ? 'available' : 'unavailable')
      })
      .catch(() => {
        if (!cancelled) setAvailability('unavailable')
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [])

  return availability
}

const HOURS_FORMATTER = new Intl.NumberFormat('pt-BR')

/** Tom do Chip conforme a classificação canônica (escala Sompo). */
const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  BAIXO: 'green',
  MODERADO: 'amber',
  ALTO: 'red',
  CRITICO: 'red',
}

/** Vistorias visíveis na timeline antes do bloco recolhível (texto mínimo no dossiê público). */
const TIMELINE_LIMIT = 8

type DossierInspection = NonNullable<DossierPublic['inspections']>[number]

/** Linha compacta da timeline: data, classificação e score. Sem link (página pública). */
function InspectionTimelineRow({ inspection }: { inspection: DossierInspection }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2.5 last:border-b-0 last:pb-0">
      <span className="text-[13.5px] font-bold text-ink">{formatDossierDate(inspection.date)}</span>
      <Chip tone={CLASSIFICATION_TONE[inspection.classification]}>
        {classificationLabel(inspection.classification)}
      </Chip>
      <span className="text-[13px] text-ink-muted">Score {formatScore(inspection.riskScore)}</span>
    </li>
  )
}

type DossierState =
  | { kind: 'loading' }
  | { kind: 'ready'; dossier: DossierPublic }
  | { kind: 'notFound' }
  | { kind: 'rateLimited'; retryAfterMs?: number }
  | { kind: 'error' }

/** Formata "YYYY-MM-DD" como DD/MM/AAAA no fuso local (evita shift de UTC). */
function formatDateOnly(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  if (!year || !month || !day) return isoDate
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    new Date(year, month - 1, day),
  )
}

/** Data do dossiê: aceita ISO completo (com hora) ou data pura. */
function formatDossierDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDateOnly(value) : formatDate(value)
}

/** Parte de data (YYYY-MM-DD) de um ISO completo; o resto do timestamp é ignorado. */
function datePart(value: string): string {
  return value.slice(0, 10)
}

/** "MM/AAAA" para o marco "Acompanhado desde". */
function formatMonthShort(value: string): string {
  const [year, month] = datePart(value).split('-').map(Number)
  if (!year || !month) return value
  return new Intl.DateTimeFormat('pt-BR', { month: '2-digit', year: 'numeric' }).format(
    new Date(year, month - 1, 1),
  )
}

/**
 * Foto do ativo (B-1): apenas a vista lateral mais recente, servida pela rota
 * pública do dossiê. Usa o MESMO enquadramento responsivo do perfil do
 * equipamento (`EquipmentProfile`/`EquipmentThumbnail`): aspect-ratio 16/10 →
 * 16/9 → 4/3 em vez de altura fixa. Falha de carregamento vira um placeholder
 * com ícone (não some), no padrão da miniatura da frota.
 */
function DossierPhoto({ token, label }: { token: string; label: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface-subtle sm:aspect-[16/9] lg:aspect-[4/3]">
      {failed ? (
        <div className="grid h-full w-full place-items-center text-ink-soft" role="img" aria-label="Foto lateral indisponível">
          <Icon name="photo_camera" className="text-[28px]" />
        </div>
      ) : (
        <img
          src={`${API_BASE_URL}/api/public/dossiers/${encodeURIComponent(token)}/photo`}
          alt={label}
          // A foto é o herói do dossiê: `lazy` aqui deixa um vazio no lugar até o
          // navegador decidir buscar (e nunca busca em contexto de aba em segundo plano).
          loading="eager"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  )
}

export function Dossier() {
  const { token } = useParams<{ token: string }>()
  const [searchParams] = useSearchParams()
  const printMode = searchParams.get('print') === '1'
  const [state, setState] = useState<DossierState>({ kind: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const prevTitle = document.title
    document.title = 'Dossiê de Saúde | Sompo'
    return () => {
      document.title = prevTitle
    }
  }, [])

  // Rota pública: aparência segue o sistema, nunca a preferência salva de um operador.
  useEffect(() => applyPublicTheme(), [])

  useEffect(() => {
    if (!token) {
      setState({ kind: 'notFound' })
      return
    }
    let cancelled = false
    setState({ kind: 'loading' })
    apiClient.public
      .dossier(token)
      .then((dossier) => {
        if (!cancelled) setState({ kind: 'ready', dossier })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (isApiError(err) && err.status === 404) {
          setState({ kind: 'notFound' })
        } else if (isApiError(err) && err.status === 429) {
          setState({ kind: 'rateLimited', retryAfterMs: err.retryAfterMs })
        } else {
          setState({ kind: 'error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [token, reloadKey])

  return (
    <main className="min-h-screen bg-canvas px-5 pb-16 print:bg-white print:px-0 print:pb-0">
      <div className="mx-auto max-w-[720px]">
        <header className="flex items-center justify-between gap-4 pb-6 pt-7 print:hidden">
          <span className="brand-lockup inline-flex items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3.5 py-2.5">
            <img src="/assets/sompo-mark.png" alt="" aria-hidden="true" className="h-8 w-8 shrink-0" />
            <span className="text-[16px] font-bold uppercase tracking-[0.04em] text-ink">SOMPO</span>
          </span>
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
            {DOSSIER.brand}
          </span>
        </header>

        {state.kind === 'loading' && (
          <Card role="status" className="p-[26px] text-center">
            <p className="m-0 text-[15px] font-bold text-ink">Carregando documento…</p>
          </Card>
        )}

        {state.kind === 'notFound' && (
          <Card role="alert" className="p-[26px] text-center">
            <p className="m-0 text-[16px] font-bold text-ink">Documento não encontrado.</p>
            <p className="m-0 mt-2 text-[13.5px] text-ink-muted">Verifique o QR code do selo e tente novamente.</p>
          </Card>
        )}

        {state.kind === 'rateLimited' && (
          <Card role="alert" className="p-[26px] text-center">
            <p className="m-0 text-[16px] font-bold text-ink">Muitas tentativas.</p>
            <p className="m-0 mt-2 text-[13.5px] text-ink-muted">
              {state.retryAfterMs != null
                ? `Aguarde ${Math.ceil(state.retryAfterMs / 1000)} segundo(s) e tente novamente.`
                : 'Aguarde um instante e tente novamente.'}
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => setReloadKey((k) => k + 1)}>
              Tentar novamente
            </Button>
          </Card>
        )}

        {state.kind === 'error' && (
          <Card role="alert" className="p-[26px] text-center">
            <p className="m-0 text-[16px] font-bold text-ink">Não foi possível carregar o documento.</p>
            <p className="m-0 mt-2 text-[13.5px] text-ink-muted">Tente novamente em instantes.</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => setReloadKey((k) => k + 1)}>
              Tentar novamente
            </Button>
          </Card>
        )}

        {state.kind === 'ready' &&
          (printMode ? (
            <SealPrintView dossier={state.dossier} token={token ?? ''} />
          ) : (
            <DossierView dossier={state.dossier} token={token ?? ''} />
          ))}
      </div>
    </main>
  )
}

/**
 * Visão de impressão: página limpa com o cartão do selo e dispara o print ao abrir.
 * É o "cartão A4" da fila S-A; aberta pelo produtor via `/dossier/<token>?print=1`.
 */
function SealPrintView({ dossier, token }: { dossier: DossierPublic; token: string }) {
  useEffect(() => {
    const timer = window.setTimeout(() => window.print(), 600)
    return () => window.clearTimeout(timer)
  }, [])

  const equipmentLabel = `${dossier.equipment.make} ${dossier.equipment.model}`

  return (
    <div className="py-4 print:py-0">
      <SealCard
        equipmentLabel={equipmentLabel}
        validUntil={dossier.profile.seal?.validUntil ?? null}
        token={token}
        actions={
          <>
            <Button onClick={() => window.print()}>{DOSSIER.imprimir}</Button>
            <Button variant="outline" to={`/dossier/${encodeURIComponent(token)}`}>
              {SEAL_CARD.abrirDossie}
            </Button>
          </>
        }
      />
    </div>
  )
}

function DossierView({ dossier, token }: { dossier: DossierPublic; token: string }) {
  const signatureAvailability = useSignatureAvailability()
  const [copied, setCopied] = useState(false)
  const { profile } = dossier
  const hours = dossier.equipment.totalOperatingHours
  const hasProfileData =
    profile.assetScore != null || profile.assetClassification != null || profile.trend != null

  // Histórico mais recente primeiro (defensivo ao ordenamento da API) — D3.
  const inspections = [...(dossier.inspections ?? [])].sort((a, b) => b.date.localeCompare(a.date))
  const hasInspections = inspections.length > 0
  const latestInspection = inspections[0]
  const earliestInspection = inspections[inspections.length - 1]
  // Gráfico de evolução: mesma decisão do perfil do equipamento (score de vistoria
  // ordenado por data asc); vistoria sem score fica de fora. Menos de 2 pontos não desenha linha.
  const scorePoints = inspections
    .map((inspection) =>
      inspection.riskScore != null ? { date: inspection.date, score: inspection.riskScore } : null,
    )
    .filter((point): point is { date: string; score: number } => point != null)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  // Timeline compacta: mais recente primeiro, extras recolhidos em `<details>` nativo.
  const timelineVisible = inspections.slice(0, TIMELINE_LIMIT)
  const timelineRest = inspections.slice(TIMELINE_LIMIT)
  const equipmentLabel = `${dossier.equipment.make} ${dossier.equipment.model}`
  const dossierUrl = dossierUrlForToken(token)

  function copyDossierLink() {
    void navigator.clipboard?.writeText(dossierUrl).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    })
  }

  return (
    <>
      {dossier.photoAvailable ? (
        <Reveal>
          <Card className="mb-3.5 overflow-hidden p-0">
            <DossierPhoto token={token} label={`Vista lateral mais recente de ${equipmentLabel}`} />
          </Card>
        </Reveal>
      ) : null}

      <Reveal delay={dossier.photoAvailable ? 0.05 : 0}>
        <Card className="mb-3.5 p-[22px]">
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
            {DOSSIER.equipamento}
          </p>
          <h2 className="mb-4 text-2xl font-extrabold text-ink">
            {dossier.equipment.make} {dossier.equipment.model}
          </h2>
          <MetaGrid
            items={[
              { label: 'Ano de fabricação', value: String(dossier.equipment.fabricationYear) },
              {
                label: 'Horas de operação',
                value: hours != null ? HOURS_FORMATTER.format(hours) : 'Não informado',
              },
            ]}
          />
        </Card>
      </Reveal>

      <Reveal delay={0.05}>
        <Card className="mb-3.5 p-[22px]">
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
            {DOSSIER.perfilSaude}
          </p>
          {hasProfileData ? (
            <div className="flex flex-wrap items-center gap-6">
              {profile.assetScore != null ? (
                <div role="img" aria-label={`Perfil ${formatScore(profile.assetScore)} de 100`}>
                  <ScoreRing score={profile.assetScore} caption="de 100" />
                </div>
              ) : null}
              <div className="flex flex-col items-start gap-2.5">
                {profile.assetClassification ? (
                  <Chip tone={CLASSIFICATION_TONE[profile.assetClassification]}>
                    {classificationLabel(profile.assetClassification)}
                  </Chip>
                ) : null}
                {profile.trend ? <TrendBadge trend={profile.trend} /> : null}
              </div>
            </div>
          ) : (
            <p className="m-0 text-[14.5px] text-ink-muted">Sem avaliação disponível.</p>
          )}
        </Card>
      </Reveal>

      <Reveal delay={0.1}>
        <Card className="mb-3.5 p-[22px]">
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
            {DOSSIER.seloSompo}
          </p>
          {profile.seal ? (
            <div className="flex flex-wrap items-center gap-5">
              <SealMark active={profile.seal.status === 'ACTIVE'} size={74} />
              <div className="min-w-[220px] flex-1">
                <SealStatusBadge status={profile.seal.status} />
                <div className="mt-2.5 flex flex-col gap-1 text-sm text-ink-muted">
                  {profile.seal.validUntil ? (
                    <span>
                      <strong className="font-bold text-ink">{DOSSIER.validoAte}</strong>{' '}
                      {formatDossierDate(profile.seal.validUntil)}
                    </span>
                  ) : null}
                  <span>
                    <strong className="font-bold text-ink">{DOSSIER.motivo}</strong>{' '}
                    {sealReasonLabel(profile.seal.reason)}
                  </span>
                </div>
              </div>
              {profile.seal.status === 'ACTIVE' && (
                <div className="mx-auto flex shrink-0 flex-col items-center gap-1.5 sm:mx-0">
                  <DossierQrCode value={dossierUrl} size={104} />
                  <span className="max-w-[150px] text-center text-[10.5px] font-bold leading-snug text-ink-muted">
                    {DOSSIER.qrCaption}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <p className="m-0 text-[14.5px] text-ink-muted">{DOSSIER.seloInativo}</p>
          )}
          {profile.seal?.status === 'ACTIVE' && (
            <div className="mt-4 flex flex-wrap gap-2.5 print:hidden">
              <Button variant="outline" size="sm" onClick={copyDossierLink}>
                {copied ? DOSSIER.linkCopiado : DOSSIER.copiarLink}
              </Button>
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                {DOSSIER.imprimir}
              </Button>
            </div>
          )}
        </Card>
      </Reveal>

      {hasInspections && earliestInspection && latestInspection ? (
        <Reveal delay={0.12}>
          <Card className="mb-3.5 p-[22px]">
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
              {DOSSIER.historico}
            </p>
            <p className="m-0 text-[13.5px] text-ink-muted">
              <strong className="font-bold text-ink">{DOSSIER.acompanhadoDesde}</strong>{' '}
              {formatMonthShort(earliestInspection.date)} · {DOSSIER.ultimaVistoria}{' '}
              {formatDossierDate(latestInspection.date)}
            </p>

            {scorePoints.length >= 2 ? (
              <div className="mt-3.5">
                <p className="m-0 mb-1.5 text-[11.5px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                  {DOSSIER.evolucao}
                </p>
                <ScoreSparkline points={scorePoints} />
              </div>
            ) : null}

            <InspectionHeatmap inspections={inspections} />

            <ol className="m-0 mt-3.5 flex list-none flex-col p-0" aria-label={DOSSIER.timelineAria}>
              {timelineVisible.map((inspection, index) => (
                <InspectionTimelineRow key={`${inspection.date}-${index}`} inspection={inspection} />
              ))}
            </ol>

            {timelineRest.length > 0 ? (
              <details className="mt-2.5">
                <summary className="cursor-pointer text-[13px] text-ink-muted">
                  {DOSSIER.maisVistorias} {timelineRest.length}{' '}
                  {timelineRest.length === 1 ? 'vistoria' : 'vistorias'}
                </summary>
                <ol className="m-0 mt-1 flex list-none flex-col p-0" aria-label={DOSSIER.timelineAria}>
                  {timelineRest.map((inspection, index) => (
                    <InspectionTimelineRow key={`${inspection.date}-${index}`} inspection={inspection} />
                  ))}
                </ol>
              </details>
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      <Reveal delay={0.2}>
        <footer className="border-t border-line pt-4 text-[12.5px] leading-relaxed text-ink-muted">
          <p className="m-0">{DOSSIER.footer}</p>
          {dossier.disclaimer ? (
            <p className="m-0 mt-2.5 text-[12px] font-semibold">{dossier.disclaimer}</p>
          ) : null}
          {signatureAvailability === 'checking' ? (
            <p className="mt-2.5 font-bold text-ink-muted">{DOSSIER.verificandoAssinatura}</p>
          ) : signatureAvailability === 'available' ? (
            <a
              href={`${API_BASE_URL}/api/public-key`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 inline-block font-bold text-brand"
            >
              {DOSSIER.verificar}
            </a>
          ) : (
            <p className="mt-2.5 font-bold text-ink-muted">{DOSSIER.assinaturaIndisponivel}</p>
          )}
        </footer>
      </Reveal>
    </>
  )
}
