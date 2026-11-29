/**
 * Reviewer.tsx, fila de revisão humana (SOMPO_REVIEWER, spec UX §5).
 *
 * Refatorada para o protótipo reviewer-flow (desktop amplo + compacto + mobile):
 * - Page head com segmented filter (Todas / Divergência / Alta prioridade) com
 *   contagens honestas derivadas apenas da lista carregada ("nesta página").
 * - Desktop amplo (≥1536px): split fila (320px) + workspace.
 * - Compacto/tablet: seletor de vistoria + workspace em largura total.
 * - Mobile: faixa de fotos + barra de decisão fixa no rodapé.
 * - Workspace em 3 passos: Contexto → Análise da IA → Decisão (reusa DecisionPanel).
 *
 * Consome:
 * - GET /api/reviewer/portfolio         → fila ranqueada por risco desc + stats.
 * - GET /api/inspections/:id            → detalhe completo (fotos, checklist, análise).
 * - GET /api/evidence/:id/signed-url    → URL assinada de cada foto.
 * - POST /api/reviewer/decisions        → decisão (APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED).
 *
 * O frontend é consumidor fiel: exibe score, classificação, divergência e confiança
 * que o backend decide. A decisão é vinculada à identidade autenticada no servidor
 * (`reviewerId` do auth, nunca vem do body).
 */

import { useEffect, useRef, useState } from 'react'
import {
  apiClient,
  isApiError,
  type Inspection,
  type OperationMode,
  type PortfolioItem,
  type PortfolioParams,
  type PortfolioStats,
  type ReviewerDecisionResponse,
  type ReviewerDecisionType,
} from '../lib/api'
import { PageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Reveal } from '../components/ui/Reveal'
import { Icon } from '../components/ui/Icon'
import { Select } from '../components/ui/Input'
import { formatDateTime, formatScore, scoreColor } from '../lib/format'
import { ReviewQueueItem } from '../components/review/review-queue-item'
import { ReviewWorkspace } from '../components/review/review-workspace'
import { inspectionTriggers } from '../components/review/triggers'
import { DossierQrCode } from '../components/dossier/qr-code'
import { loadInspectionDetail } from '../lib/inspection-detail'
import { COMMON, REVIEWER } from '../lib/copy'

const PAGE_SIZE = 20

/** URL pública do Dossiê — mesma origin do SPA (rota pública, fora do Clerk). D4. */
function publicDossierUrl(token: string): string {
  return `${window.location.origin}/dossier/${encodeURIComponent(token)}`
}

const RISK_RANGE_OPTIONS = [
  { value: '', label: 'Todos os riscos' },
  { value: '70-100', label: 'Risco alto (70 a 100)' },
  { value: '50-69', label: 'Risco moderado (50 a 69)' },
  { value: '0-49', label: 'Risco baixo (0 a 49)' },
]

const DECISION_LABEL: Record<ReviewerDecisionType, string> = {
  APPROVED_SEAL: 'Aprovado, selo emitido',
  REJECTED: 'Rejeitado',
  RE_INSPECTION_REQUESTED: 'Nova vistoria solicitada',
}

type SegmentKey = 'all' | 'divergence' | 'high_priority'

const SEGMENTS: Array<{ key: SegmentKey; label: string }> = [
  { key: 'all', label: REVIEWER.segmentTodas },
  { key: 'divergence', label: REVIEWER.segmentDivergencia },
  { key: 'high_priority', label: REVIEWER.segmentAltaPrioridade },
]

interface Filters {
  q: string
  operationMode: OperationMode | ''
  riskRange: string
}

function itemSub(item: PortfolioItem): string {
  const parts: string[] = []
  if (item.riskScore != null) parts.push(`Score ${formatScore(item.riskScore)}`)
  if (item.divergence && item.divergence.length > 0) parts.push('divergência')
  else if (item.criticalFailuresCount != null && item.criticalFailuresCount >= 1) parts.push('falha crítica')
  else if (item.needsHumanReview) parts.push('revisão humana')
  if (item.submittedAt) parts.push(formatDateTime(item.submittedAt))
  return parts.join(' · ')
}

export function Reviewer() {
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState<Filters>({ q: '', operationMode: '', riskRange: '' })
  const [draftQ, setDraftQ] = useState('')

  const [data, setData] = useState<PortfolioItem[]>([])
  const [stats, setStats] = useState<PortfolioStats | null>(null)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [decidedIds, setDecidedIds] = useState<Set<string>>(new Set())
  const [refreshToken, setRefreshToken] = useState(0)

  const [segment, setSegment] = useState<SegmentKey>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedItem, setSelectedItem] = useState<PortfolioItem | null>(null)
  const [detail, setDetail] = useState<Inspection | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [evidenceUrls, setEvidenceUrls] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<string | null>(null)
  const [issuedLink, setIssuedLink] = useState<string | null>(null)
  const [issuedSealId, setIssuedSealId] = useState<string | null>(null)
  const [reissuingSeal, setReissuingSeal] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [step, setStep] = useState(0)
  const [mobileOpen, setMobileOpen] = useState(false)
  const detailReqRef = useRef(0)

  // Fila do portfólio, recarregada quando filtros/página mudam ou após uma decisão.
  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params: PortfolioParams = { page, pageSize: PAGE_SIZE }
        if (filters.q) params.q = filters.q
        if (filters.operationMode) params.operationMode = filters.operationMode
        if (filters.riskRange) params.riskRange = filters.riskRange
        const res = await apiClient.reviewer.portfolio(params)
        if (cancelled) return
        setData(res.data)
        setStats(res.stats)
        setTotal(res.total)
        setHasMore(res.hasMore)
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Não foi possível carregar a fila de revisão.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [page, filters, refreshToken])

  function openDetail(id: string, item?: PortfolioItem) {
    const req = ++detailReqRef.current
    setSelectedId(id)
    if (item) setSelectedItem(item)
    setDetail(null)
    setEvidenceUrls({})
    setDetailError(null)
    setBanner(null)
    setStep(0)
    setMobileOpen(false)
    setDetailLoading(true)
    void loadDetail(id, req)
  }

  async function loadDetail(id: string, req: number) {
    try {
      const { inspection, evidenceUrls } = await loadInspectionDetail(id)
      if (req !== detailReqRef.current) return
      setDetail(inspection)
      setEvidenceUrls(evidenceUrls)
    } catch (err) {
      if (req !== detailReqRef.current) return
      setDetailError(isApiError(err) ? err.message : 'Não foi possível carregar o detalhe da vistoria.')
    } finally {
      if (req === detailReqRef.current) setDetailLoading(false)
    }
  }

  function closeDetail() {
    setSelectedId(null)
    setSelectedItem(null)
    setDetail(null)
    setEvidenceUrls({})
    setDetailError(null)
    setStep(0)
  }

  function retryDetail() {
    if (!selectedId) return
    setDetail(null)
    setEvidenceUrls({})
    setDetailError(null)
    setStep(0)
    setDetailLoading(true)
    const req = ++detailReqRef.current
    void loadDetail(selectedId, req)
  }

  function handleDecided(result: ReviewerDecisionResponse) {
    const issued = result.decision === 'APPROVED_SEAL' ? (result.sealToken ?? null) : null
    setIssuedLink(issued)
    setIssuedSealId(issued ? (result.sealId ?? null) : null)
    setCopiedLink(false)
    setBanner(
      issued
        ? 'Decisão registrada: aprovada. Selo emitido.'
        : `Decisão registrada: ${DECISION_LABEL[result.decision].toLowerCase()}.`,
    )
    setDecidedIds((prev) => {
      const next = new Set(prev)
      next.add(result.inspectionId)
      return next
    })
    closeDetail()
    setRefreshToken((n) => n + 1)
  }

  function copyIssuedLink() {
    if (!issuedLink) return
    const url = publicDossierUrl(issuedLink)
    const done = () => {
      setCopiedLink(true)
      window.setTimeout(() => setCopiedLink(false), 2200)
    }
    try {
      void navigator.clipboard?.writeText(url).then(done).catch(() => {})
    } catch {
      // clipboard indisponível — mantém o link visível para copiar manualmente
    }
  }

  /** S-A (A1): recupera o link perdido rotacionando o token do selo vigente. */
  async function handleReissueSeal() {
    if (!issuedSealId) return
    setReissuingSeal(true)
    try {
      const result = await apiClient.seals.reissue(issuedSealId)
      setIssuedLink(result.token)
      setCopiedLink(false)
      setBanner('Novo QR gerado. O link anterior deixou de funcionar.')
    } catch (err) {
      setBanner(isApiError(err) ? err.message : 'Não foi possível reemitir o QR do selo.')
    } finally {
      setReissuingSeal(false)
    }
  }

  function applyQ() {
    setPage(1)
    setFilters((f) => ({ ...f, q: draftQ.trim() }))
  }

  function applyOperationMode(mode: OperationMode | '') {
    setPage(1)
    setFilters((f) => ({ ...f, operationMode: mode }))
  }

  function applyRiskRange(range: string) {
    setPage(1)
    setFilters((f) => ({ ...f, riskRange: range }))
  }

  function clearFilters() {
    setDraftQ('')
    setPage(1)
    setFilters({ q: '', operationMode: '', riskRange: '' })
  }

  function handleMobileConfirm() {
    if (step !== 2) {
      setStep(2)
      return
    }
    document.getElementById('review-decision')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const baseVisible = data.filter((it) => !decidedIds.has(it.inspectionId))
  const segmentCounts = {
    all: baseVisible.length,
    divergence: baseVisible.filter((it) => it.divergence && it.divergence.length > 0).length,
    high_priority: baseVisible.filter((it) => (it.riskScore ?? 0) >= 70 || it.needsHumanReview).length,
  }
  const visible = baseVisible.filter((it) => {
    if (segment === 'divergence') return it.divergence && it.divergence.length > 0
    if (segment === 'high_priority') return (it.riskScore ?? 0) >= 70 || it.needsHumanReview
    return true
  })

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const hasFilters = filters.q !== '' || filters.operationMode !== '' || filters.riskRange !== ''
  const detailTriggers = detail ? inspectionTriggers(detail) : []

  let queueEmpty: string
  if (baseVisible.length === 0) {
    if (data.length > 0) queueEmpty = REVIEWER.filaDecididasSessao
    else if (hasFilters) queueEmpty = REVIEWER.filaVaziaFiltros
    else queueEmpty = REVIEWER.filaVazia
  } else {
    queueEmpty = REVIEWER.filaSegmentoVazio
  }

  const meta = (
    <>
      {stats ? `${stats.pendingReview} ${REVIEWER.vistoriasAguardando}.` : REVIEWER.meta}
      {total > baseVisible.length && (
        <span className="text-ink-soft"> · {baseVisible.length} {REVIEWER.nestaPagina}</span>
      )}
    </>
  )

  return (
    <section className="flex flex-col gap-[18px]">
      <Reveal>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <PageHeader eyebrow={REVIEWER.eyebrow} title={REVIEWER.title} meta={meta} />
          <div
            role="group"
            aria-label="Filtrar fila de revisão"
            className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border border-line bg-surface-subtle p-1"
          >
            {SEGMENTS.map((seg) => {
              const active = segment === seg.key
              return (
                <button
                  key={seg.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSegment(seg.key)}
                  className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-extrabold transition sm:px-3 sm:py-1.5 sm:text-xs ${
                    active ? 'bg-surface text-ink shadow-card' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {seg.label} ({segmentCounts[seg.key]})
                </button>
              )
            })}
          </div>
        </div>
      </Reveal>

      {banner && (
        <p
          role="status"
          className="m-0 rounded-[10px] border border-success bg-success-soft px-3.5 py-3 text-sm text-success-dark"
        >
          {banner}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-3 text-sm text-danger-dark"
        >
          {error}
        </p>
      )}

      {issuedLink ? (
        <Reveal>
          <Card className="p-[22px]">
            <div className="flex flex-wrap items-start gap-x-6 gap-y-5">
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand">
                      {REVIEWER.seloEmitido}
                    </p>
                    <p className="m-0 mt-1 text-sm text-ink-muted">{REVIEWER.seloEmitidoDesc}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0 px-2"
                    aria-label={REVIEWER.dispensar}
                    onClick={() => setIssuedLink(null)}
                  >
                    ✕
                  </Button>
                </div>
                <p className="mt-3 break-all rounded-[10px] border border-line bg-surface-subtle px-3 py-2 font-mono text-[12px] text-ink">
                  {publicDossierUrl(issuedLink)}
                </p>
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <Button to={`/dossier/${encodeURIComponent(issuedLink)}`}>{REVIEWER.abrirDossie}</Button>
                  <Button variant="outline" onClick={copyIssuedLink}>
                    {copiedLink ? REVIEWER.linkCopiado : REVIEWER.copiarLink}
                  </Button>
                  {issuedSealId && (
                    <Button variant="ghost" disabled={reissuingSeal} onClick={() => void handleReissueSeal()}>
                      {reissuingSeal ? REVIEWER.reemitindo : REVIEWER.reemitir}
                    </Button>
                  )}
                </div>
              </div>
              <div className="mx-auto flex shrink-0 flex-col items-center gap-1.5 sm:mx-0">
                <DossierQrCode value={publicDossierUrl(issuedLink)} size={104} />
                <span className="text-[11px] font-bold text-ink-muted">{REVIEWER.qrCaption}</span>
              </div>
            </div>
          </Card>
        </Reveal>
      ) : null}

      {/* Seletor de vistoria (mobile) */}
      <Reveal className="2xl:hidden">
        <div className="relative">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((o) => !o)}
            className="flex w-full items-center gap-3 rounded-[15px] border border-line bg-surface p-3.5 text-left shadow-card"
          >
            <span className="min-w-0 flex-1">
              {selectedItem?.equipment ? (
                <>
                  <b className="block truncate text-[15px] font-extrabold text-ink">
                    {selectedItem.equipment.make} {selectedItem.equipment.model}
                  </b>
                  <span className="block truncate text-[11.5px] font-bold text-ink-muted">
                    {itemSub(selectedItem)}
                  </span>
                </>
              ) : (
                <b className="block text-[15px] font-extrabold text-ink">Selecione uma vistoria</b>
              )}
            </span>
            <Icon
              name="expand_more"
              className={`shrink-0 text-[20px] text-ink-soft transition-transform duration-200 ${mobileOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {mobileOpen && (
            <div
              role="listbox"
              className="scrollbar-app absolute left-0 right-0 top-[calc(100%+6px)] z-[60] max-h-[320px] overflow-auto rounded-[15px] border border-line bg-surface p-1.5 shadow-[0_18px_40px_rgba(16,24,40,0.14)]"
            >
              {visible.length === 0 ? (
                <p className="px-3 py-2.5 text-[13px] font-bold text-ink-muted">{queueEmpty}</p>
              ) : (
                visible.map((item, i) => {
                  const sel = selectedId === item.inspectionId
                  const name = item.equipment ? `${item.equipment.make} ${item.equipment.model}` : 'Equipamento'
                  return (
                    <button
                      key={item.inspectionId}
                      type="button"
                      role="option"
                      aria-selected={sel}
                      onClick={() => openDetail(item.inspectionId, item)}
                      className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-left text-[13px] font-bold ${
                        sel ? 'bg-brand-soft text-brand-dark' : 'text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      <span className="text-[11px] font-bold text-ink-soft">{i + 1}</span>
                      {item.riskScore != null && (
                        <span className="shrink-0 text-[12px] font-extrabold" style={{ color: scoreColor(item.riskScore) }}>
                          {formatScore(item.riskScore)}
                        </span>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>
      </Reveal>

      <div className="grid items-start gap-[18px] 2xl:grid-cols-[320px_minmax(0,1fr)]">
        {/* Fila (desktop) */}
        <div className="hidden min-w-0 2xl:block">
          <div className="sticky top-20 flex max-h-[calc(100dvh-7rem)] min-h-0 flex-col gap-3 overflow-hidden">
            <div className="flex h-10 items-center gap-2 rounded-[10px] border border-line bg-surface px-3">
              <Icon name="search" className="shrink-0 text-[16px] text-ink-soft" />
              <input
                value={draftQ}
                onChange={(e) => setDraftQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyQ()
                }}
                placeholder={REVIEWER.buscarFila}
                aria-label="Buscar na fila de revisão"
                className="w-full bg-transparent text-[13px] font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
              />
            </div>

            <div className="flex gap-2">
              <Select
                className="min-w-0 flex-1"
                value={filters.operationMode}
                onChange={(e) => applyOperationMode(e.target.value as OperationMode | '')}
                aria-label="Modo de operação"
              >
                <option value="">{COMMON.todos}</option>
                <option value="CAMPO">Campo</option>
                <option value="TRANSPORTE">Transporte</option>
              </Select>
              <Select
                className="min-w-0 flex-1"
                value={filters.riskRange}
                onChange={(e) => applyRiskRange(e.target.value)}
                aria-label="Faixa de risco"
              >
                {RISK_RANGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>

            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters} className="self-start">
                Limpar filtros
              </Button>
            )}

            <div className="scrollbar-app min-h-0 flex-1 overflow-y-auto pr-1">
              <div className="flex flex-col gap-3">
            {loading ? (
              <div className="rounded-[15px] border border-line bg-surface p-8 text-center text-sm text-ink-muted shadow-card">
                {REVIEWER.carregandoFila}
              </div>
            ) : visible.length === 0 ? (
              <div className="rounded-[15px] border border-dashed border-line bg-surface-subtle p-6 text-center text-[13.5px] leading-relaxed text-ink-muted">
                {queueEmpty}
              </div>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                {visible.map((item, i) => (
                  <li key={item.inspectionId}>
                    <Reveal delay={Math.min(i * 0.04, 0.3)}>
                      <ReviewQueueItem
                        item={item}
                        selected={selectedId === item.inspectionId}
                        onSelect={(id) => openDetail(id, item)}
                      />
                    </Reveal>
                  </li>
                ))}
              </ul>
            )}

            {!loading && data.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Anterior
                </Button>
                <span className="text-[12px] text-ink-muted">
                  Página {page} de {totalPages} · {total}
                </span>
                <Button variant="ghost" size="sm" disabled={!hasMore} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            )}
              </div>
            </div>
          </div>
        </div>

        {/* Workspace */}
        <div className="min-w-0">
          {detailLoading ? (
            <Card className="p-8 text-center text-sm text-ink-muted shadow-card">
              {REVIEWER.carregandoVistoria}
            </Card>
          ) : detailError ? (
            <Card className="flex flex-col items-center gap-3 p-8 text-center">
              <p className="m-0 text-[14.5px] text-ink-muted">{detailError}</p>
              <div className="flex flex-wrap justify-center gap-2.5">
                <Button variant="ghost" onClick={closeDetail}>
                  {REVIEWER.fecharDetalhe}
                </Button>
                <Button variant="outline" onClick={retryDetail}>
                  {REVIEWER.tentarNovamente}
                </Button>
              </div>
            </Card>
          ) : !detail ? (
            <Card className="p-8 text-center text-[14.5px] text-ink-muted">
              {REVIEWER.selecioneVistoria}
            </Card>
          ) : (
            <Reveal delay={0.06}>
              <ReviewWorkspace
                item={selectedItem}
                inspection={detail}
                evidenceUrls={evidenceUrls}
                triggers={detailTriggers}
                step={step}
                onStepChange={setStep}
                onDecided={handleDecided}
                onClose={closeDetail}
              />
            </Reveal>
          )}
        </div>
      </div>

      {/* Barra de decisão fixa (mobile) */}
      {detail && !detailLoading && !detailError && (
        <>
          <div className="fixed inset-x-0 bottom-[calc(68px+env(safe-area-inset-bottom))] z-40 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:bottom-0 2xl:hidden">
            <Button className="w-full" onClick={handleMobileConfirm}>
              {step === 2 ? 'Revisar decisão' : REVIEWER.confirmarDecisao}
            </Button>
          </div>
          <div className="h-24 2xl:hidden" aria-hidden="true" />
        </>
      )}
    </section>
  )
}
