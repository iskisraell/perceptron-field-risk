/**
 * EquipmentProfile.tsx: perfil do equipamento (spec UX §4.3).
 *
 * Consome:
 * - GET /api/equipment/:id               → identidade do ativo (+ `hasProfile`).
 * - GET /api/equipment/:id/profile       → veredito do ativo (chamado só quando `hasProfile`).
 * - GET /api/equipment/:id/inspections   → linha do tempo de vistorias.
 *
 * Exibe score do ativo (assetScore), classificação, tendência, eixos, conformidade,
 * flags de histórico, elegibilidade do Selo, selo vigente e o histórico de vistorias.
 * O frontend é consumidor fiel: nada aqui decide score, o backend é guardião.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useUser } from '@clerk/react'
import {
  apiClient,
  isApiError,
  type Equipment,
  type EquipmentProfile,
  type EquipmentTelemetryResponse,
  type HistoryFlagSeverity,
  type Inspection,
  type SealExpiryWarning,
} from '../lib/api'
import { EquipmentStatusBadge, InspectionStatusBadge, SealStatusBadge } from '../components/ui/StatusBadge'
import { ScoreRing } from '../components/ui/ScoreRing'
import { ScoreSparkline } from '../components/ui/score-sparkline'
import { TrendBadge } from '../components/ui/TrendBadge'
import { Card } from '../components/ui/Card'
import { Chip } from '../components/ui/Chip'
import { SealMark } from '../components/ui/SealMark'
import { Reveal } from '../components/ui/Reveal'
import { Button } from '../components/ui/Button'
import { PageHeader } from '../components/ui/PageHeader'
import { classificationLabel, formatDate, formatDateTime, formatScore } from '../lib/format'
import { SEAL_CARD } from '../lib/copy'
import { collectConfirmedInspections } from '../lib/inspection-history'
import { ROLES } from '../lib/roles'
import { EquipmentThumbnail } from '../components/fleet/equipment-thumbnail'
import { resolveLatestEquipmentThumbnailUrl } from '../components/fleet/equipment-thumbnail-loader'
import { SealCard, dossierUrlForToken } from '../components/dossier/seal-card'

const AXIS_META: Array<{ key: 'physical_condition' | 'operational_compliance' | 'context'; label: string }> = [
  { key: 'physical_condition', label: 'Condição física' },
  { key: 'operational_compliance', label: 'Conformidade operacional' },
  { key: 'context', label: 'Contexto' },
]

const SEVERITY_LABEL: Record<HistoryFlagSeverity, string> = {
  INFO: 'Informação',
  WARNING: 'Atenção',
  CRITICAL: 'Crítico',
}

type ProfileStatus = 'loading' | 'ready' | 'missing' | 'error'

const CARD_TITLE_CLS = 'm-0 text-[13px] font-bold uppercase tracking-[0.1em] text-ink-muted'

export function EquipmentProfile() {
  const { id } = useParams<{ id: string }>()
  const { user } = useUser()
  const role = user?.publicMetadata?.role
  // Ações e deep-links do produtor não valem para o operador: /wizard e /inspections/:id
  // são rotas exclusivas de RURAL_USER/SOMPO_REVIEWER. O operador só enxerga o perfil.
  const isProducer = role === ROLES.RURAL_USER
  const canOpenInspection = role === ROLES.RURAL_USER || role === ROLES.SOMPO_REVIEWER
  const [equipment, setEquipment] = useState<Equipment | null>(null)
  const [profile, setProfile] = useState<EquipmentProfile | null>(null)
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('loading')
  const [inspections, setInspections] = useState<Inspection[]>([])
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null)
  const [thumbnailLoading, setThumbnailLoading] = useState(true)
  const [telemetry, setTelemetry] = useState<EquipmentTelemetryResponse | null>(null)
  const [telemetryError, setTelemetryError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // S-A: o token cru do QR só existe no cliente; o produtor gera/reemite pelo selo vigente.
  const [sealToken, setSealToken] = useState<string | null>(null)
  const [sealReissuing, setSealReissuing] = useState(false)
  const [sealError, setSealError] = useState<string | null>(null)
  const [sealLinkCopied, setSealLinkCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!id) return
      setLoading(true)
      setError(null)
      setThumbnailUrl(null)
      setThumbnailLoading(true)
      try {
        const eq = await apiClient.equipment.get(id)
        if (cancelled) return
        setEquipment(eq)

        // Perfil só é consultado quando o DTO declara perfil gerado (hasProfile).
        // Sem perfil não há chamada 404 esperada; o 404 residual (raça) ainda vira 'missing'.
        if (eq.hasProfile) {
          try {
            const p = await apiClient.equipment.profile(id)
            if (cancelled) return
            setProfile(p)
            setProfileStatus('ready')
          } catch (err) {
            if (cancelled) return
            if (isApiError(err) && err.status === 404) {
              setProfileStatus('missing')
            } else {
              setProfileStatus('error')
              setError(isApiError(err) ? err.message : 'Falha ao carregar o perfil do equipamento.')
            }
          }
        } else {
          setProfileStatus('missing')
        }

        const page = await apiClient.equipment.inspections(id, { pageSize: 20 })
        const details = await Promise.allSettled(page.data.map((inspection) => apiClient.inspections.get(inspection.id)))
        if (!cancelled) {
          const { confirmed, hasUnrelatedFailure } = collectConfirmedInspections(page.data, details)
          setInspections(confirmed)
          if (hasUnrelatedFailure) setError('Algumas vistorias não puderam ser carregadas.')
        }

        // Miniatura: o detalhe do equipamento já aponta a evidência LATERAL_VIEW mais
        // recente; uma assinatura resolve. Antes, o cliente varria os detalhes de até
        // 50 vistorias só para achar essa foto.
        const detailedInspections = details.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
        const resolvedThumbnailUrl = eq.latestLateralEvidenceId
          ? await apiClient.evidence
              .signedUrl(eq.latestLateralEvidenceId)
              .then((res) => res.url)
              .catch(() => null)
          : await resolveLatestEquipmentThumbnailUrl(detailedInspections)
        if (!cancelled) setThumbnailUrl(resolvedThumbnailUrl)

        try {
          const telemetryResult = await apiClient.equipment.telemetry(id)
          if (!cancelled) setTelemetry(telemetryResult)
        } catch (err) {
          if (!cancelled) setTelemetryError(isApiError(err) ? err.message : 'Falha ao consultar a fonte Oracle.')
        }
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Falha ao carregar o equipamento.')
      } finally {
        if (!cancelled) {
          setThumbnailLoading(false)
          setLoading(false)
        }
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  const scoreOverTime = useMemo(() => {
    return inspections
      .map((ins) => {
        const score = ins.scoreSnapshot?.riskScore ?? ins.geminiAnalysis?.riskScore
        return score != null && ins.occurredAt ? { date: ins.occurredAt, score } : null
      })
      .filter((x): x is { date: string; score: number } => x != null)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
  }, [inspections])

  async function handleReissueSealToken(sealId: string) {
    setSealReissuing(true)
    setSealError(null)
    try {
      const result = await apiClient.seals.reissue(sealId)
      setSealToken(result.token)
    } catch (err) {
      setSealError(isApiError(err) ? err.message : SEAL_CARD.erroQr)
    } finally {
      setSealReissuing(false)
    }
  }

  function copySealLink() {
    if (!sealToken) return
    void navigator.clipboard?.writeText(dossierUrlForToken(sealToken)).then(() => {
      setSealLinkCopied(true)
      window.setTimeout(() => setSealLinkCopied(false), 2000)
    })
  }

  if (loading) return <p className="py-12 text-center text-[14px] text-ink-muted">Carregando perfil…</p>

  if (!equipment) {
    return (
      <section className="mx-auto flex w-full max-w-[860px] flex-col gap-[18px]">
        <PageHeader eyebrow="Perfil do equipamento" title="Equipamento não encontrado" />
        <Card className="flex flex-col gap-4 p-5">
          <p className="m-0 text-[14px] text-ink-muted">{error ?? 'Não foi possível carregar o equipamento.'}</p>
          <div>
            <Button variant="ghost" to="/fleet">
              Voltar à frota
            </Button>
          </div>
        </Card>
      </section>
    )
  }

  const seal = profile?.currentSeal ?? null
  const metaParts = [
    equipment.fabricationYear ? String(equipment.fabricationYear) : null,
    equipment.totalOperatingHours != null ? `${equipment.totalOperatingHours} h` : null,
  ].filter((x): x is string => x != null)

  return (
    <section className="mx-auto flex w-full max-w-[860px] flex-col gap-[18px]">
      <Link to="/fleet" className="self-start text-[13.5px] font-bold text-ink-muted transition hover:text-ink">
        ← Voltar à frota
      </Link>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(260px,340px)] lg:items-start">
        <PageHeader
          eyebrow="Perfil do equipamento"
          title={`${equipment.make} ${equipment.model}`}
          meta={metaParts.join(' · ') || 'Sem ano e horas registrados'}
          actions={<EquipmentStatusBadge status={equipment.status} sealConfirmed={seal?.status === 'ACTIVE'} />}
        />
        <figure className="m-0 overflow-hidden rounded-[15px] border border-line bg-surface p-1.5 shadow-card">
          <EquipmentThumbnail
            equipment={equipment}
            url={thumbnailUrl}
            loading={thumbnailLoading}
            className="aspect-[16/10] w-full rounded-[11px] sm:aspect-[16/9] lg:aspect-[4/3]"
          />
          <figcaption className="px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
            Vista lateral mais recente
          </figcaption>
        </figure>
      </div>

      {isProducer && (
        <Button to="/wizard" className="self-start">
          Nova vistoria
        </Button>
      )}

      {seal && seal.status === 'ACTIVE' ? (
        <Reveal delay={0.02}>
          <SealCard
            equipmentLabel={`${equipment.make} ${equipment.model}`}
            validUntil={seal.validUntil ?? null}
            token={sealToken}
            actions={
              <>
                {sealToken ? (
                  <>
                    <Button variant="outline" size="sm" to={`/dossier/${encodeURIComponent(sealToken)}`}>
                      {SEAL_CARD.abrirDossie}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      to={`/dossier/${encodeURIComponent(sealToken)}?print=1`}
                    >
                      {SEAL_CARD.imprimirCartao}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={copySealLink}>
                      {sealLinkCopied ? 'Link copiado!' : 'Copiar link'}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" disabled={sealReissuing} onClick={() => void handleReissueSealToken(seal.id)}>
                    {sealReissuing ? SEAL_CARD.gerandoQr : SEAL_CARD.gerarQr}
                  </Button>
                )}
              </>
            }
          />
          {!sealToken && <p className="m-0 mt-2 text-[12.5px] text-ink-muted">{SEAL_CARD.avisoRotacao}</p>}
          {sealError && (
            <p role="alert" className="m-0 mt-2 text-[13px] font-semibold text-danger-dark">
              {sealError}
            </p>
          )}
          {seal.expiryWarning && (
            <p className="m-0 mt-2">
              <Chip tone="amber">{sealExpiryWarningLabel(seal.expiryWarning, seal.validUntil)}</Chip>
            </p>
          )}
        </Reveal>
      ) : seal ? (
        <Reveal delay={0.02}>
          <Card className="flex flex-wrap items-center gap-3 p-4">
            <SealMark active={false} size={48} />
            <SealStatusBadge status={seal.status} />
            {seal.validUntil && <span className="text-[14px] text-ink">Válido até {formatDate(seal.validUntil)}</span>}
          </Card>
        </Reveal>
      ) : null}

      {profileStatus === 'missing' && (
        <Card className="p-5">
          <p className="m-0 text-[14px] text-ink-muted">
            Este equipamento ainda não tem perfil. Ele é gerado após vistorias fechadas com análise da IA da Sompo.
          </p>
        </Card>
      )}
      {profileStatus === 'error' && error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      {telemetry && (
        <Reveal delay={0.04}>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className={CARD_TITLE_CLS}>Telemetria Oracle</h2>
                <p className="m-0 mt-1 text-[13px] text-ink-muted">Contexto externo, agregado por rota e somente leitura.</p>
              </div>
              <Chip tone={telemetry.available ? 'green' : 'amber'}>
                {telemetry.available ? 'Vínculo confirmado' : telemetry.status === 'MAPPING_PENDING' ? 'Vínculo pendente' : 'Sem dados'}
              </Chip>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <TelemetryMetric label="Distância" value={telemetry.available ? formatTelemetryNumber(telemetry.aggregate.distanceKm, ' km') : '—'} />
              <TelemetryMetric label="Duração" value={telemetry.available ? formatTelemetryNumber(telemetry.aggregate.durationMinutes, ' min') : '—'} />
              <TelemetryMetric label="Eventos" value={telemetry.available ? formatTelemetryNumber(telemetry.aggregate.drivingEventCount) : '—'} />
              <TelemetryMetric label="Qualidade" value={telemetry.available ? telemetry.aggregate.provenance.quality : '—'} />
            </div>
            {telemetry.available ? (
              <p className="m-0 border-t border-line pt-2.5 text-[12.5px] text-ink-muted">
                Dados reais anonimizados, históricos/replay, de origem rodoviária externa. Não foram capturados pelo aplicativo e não representam automaticamente uma operação agrícola.
              </p>
            ) : (
              <p className="m-0 border-t border-line pt-2.5 text-[12.5px] text-ink-muted">
                {telemetry.message} A tela não exibe números até existir um vínculo autorizado entre este equipamento e a frota Oracle.
              </p>
            )}
          </Card>
        </Reveal>
      )}
      {telemetryError && <p className="m-0 text-[13.5px] text-ink-muted">{telemetryError}</p>}

      {profile && profileStatus === 'ready' && (
        <>
          <Reveal>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className={CARD_TITLE_CLS}>Veredito do ativo</h2>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="pb-5">
                  <ScoreRing
                    score={profile.assetScore}
                    caption={classificationLabel(profile.assetClassification)}
                    size={168}
                  />
                </div>
                <TrendBadge trend={profile.trend} />
              </div>
              {profile.trendBasis && <p className="m-0 text-[13.5px] text-ink-muted">{profile.trendBasis}</p>}

              <div className="rounded-[10px] border border-line bg-surface-subtle p-3.5">
                {profile.seal.eligible ? (
                  <p className="m-0 text-[14.5px] font-bold text-success">
                    Elegível para o Selo. A emissão depende de revisão de um especialista.
                  </p>
                ) : (
                  <p className="m-0 text-[14.5px] text-danger">
                    Este equipamento não está elegível para o Selo agora
                    {profile.seal.reason ? `: ${profile.seal.reason}` : '.'}
                  </p>
                )}
                {profile.seal.blockingFlags && profile.seal.blockingFlags.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {[...new Set(profile.seal.blockingFlags)].map((flag) => (
                      <Chip key={flag} tone="red">
                        {flag}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>

              {(profile.needsHumanReview || profile.awaitingReview) && (
                <p
                  className="m-0 rounded-[10px] border border-warning bg-warning-soft px-3.5 py-2.5 text-[13.5px] text-warning-dark"
                  role="status"
                >
                  Perfil aguardando revisão humana.
                </p>
              )}

              {profile.recommendation && (
                <p className="m-0 rounded-[10px] border-l-4 border-brand bg-surface-subtle px-3.5 py-3 text-[14.5px] text-ink">
                  {profile.recommendation}
                </p>
              )}
            </Card>
          </Reveal>

          <Reveal delay={0.06}>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className={CARD_TITLE_CLS}>Eixos</h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
                {AXIS_META.map(({ key, label }) => {
                  const entry = profile.axisSummary?.[key]
                  if (!entry) return null
                  return (
                    <div
                      key={key}
                      className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-subtle p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <h3 className="m-0 text-[15px] font-bold text-ink">{label}</h3>
                        <TrendBadge trend={entry.trend} />
                      </div>
                      <Chip tone={entry.consistent ? 'green' : 'red'} className="self-start">
                        {entry.consistent ? 'Consistente' : 'Inconsistente'}
                      </Chip>
                      {entry.observations.length > 0 && (
                        <ul className="m-0 space-y-1 pl-[18px] text-[14px] text-ink">
                          {entry.observations.map((obs, i) => (
                            <li key={i}>{obs}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )
                })}
              </div>
            </Card>
          </Reveal>

          <Reveal delay={0.12}>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className={CARD_TITLE_CLS}>Conformidade</h2>
              {profile.compliance && (
                <>
                  <Chip tone={profile.compliance.consistent ? 'green' : 'red'} className="self-start">
                    {profile.compliance.consistent ? 'Consistente' : 'Inconsistente'}
                  </Chip>
                  {profile.compliance.consistentAxis.length > 0 && (
                    <p className="m-0 text-[13.5px] text-ink-muted">
                      Eixos consistentes: {profile.compliance.consistentAxis.join(', ')}
                    </p>
                  )}
                  {profile.compliance.inconsistentAxis.length > 0 && (
                    <p className="m-0 text-[13.5px] text-ink-muted">
                      Eixos inconsistentes: {profile.compliance.inconsistentAxis.join(', ')}
                    </p>
                  )}
                  {profile.compliance.observations.length > 0 && (
                    <ul className="m-0 space-y-1 pl-[18px] text-[14px] text-ink">
                      {profile.compliance.observations.map((obs, i) => (
                        <li key={i}>{obs}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </Card>
          </Reveal>

          <Reveal delay={0.18}>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className={CARD_TITLE_CLS}>Histórico</h2>
              {profile.historyFlags && profile.historyFlags.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                  {profile.historyFlags.map((flag, i) => (
                    <li
                      key={`${flag.code}-${i}`}
                      className={`rounded-[10px] border p-3.5 ${
                        flag.severity === 'CRITICAL'
                          ? 'border-danger bg-danger-soft'
                          : flag.severity === 'WARNING'
                            ? 'border-warning bg-warning-soft'
                            : 'border-line bg-surface-subtle'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-[13.5px] font-bold text-ink">{flag.code}</span>
                        <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                          {SEVERITY_LABEL[flag.severity]}
                        </span>
                        {flag.blocking && <Chip tone="red">Bloqueante</Chip>}
                      </div>
                      <p className="m-0 mt-1.5 text-[14px] text-ink">{flag.detail}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-[13.5px] text-ink-muted">Sem flags no histórico.</p>
              )}
            </Card>
          </Reveal>

          <Reveal delay={0.24}>
            <Card className="flex flex-col gap-3 p-5">
              <h2 className={CARD_TITLE_CLS}>Evolução do score</h2>
              {scoreOverTime.length >= 2 ? (
                <ScoreSparkline points={scoreOverTime} />
              ) : (
                <p className="m-0 text-[13.5px] text-ink-muted">
                  {inspections.length === 0
                    ? 'Sem vistorias registradas para montar a evolução.'
                    : 'A listagem não traz o score de cada vistoria. Consulte a vistoria para ver o score do evento.'}
                </p>
              )}
              <p className="m-0 border-t border-line pt-2 text-[12.5px] text-ink-muted">
                Perfil calculado com base nas últimas {profile.window.includedCount} vistorias de{' '}
                {formatDate(profile.window.minAt)} a {formatDate(profile.window.maxAt)}
                {profile.window.pendingReviewCount > 0
                  ? ` · ${profile.window.pendingReviewCount} aguardando revisão`
                  : ''}.
              </p>
            </Card>
          </Reveal>
        </>
      )}

      <Reveal delay={0.3}>
        <Card className="flex flex-col gap-3 p-5">
          <h2 className={CARD_TITLE_CLS}>Histórico de vistorias</h2>
          {inspections.length === 0 ? (
            <p className="m-0 text-[13.5px] text-ink-muted">Nenhuma vistoria registrada para este equipamento.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {inspections.map((ins) => {
                const score = ins.scoreSnapshot?.riskScore ?? ins.geminiAnalysis?.riskScore
                const classification = ins.geminiAnalysis?.classification ?? ins.scoreSnapshot?.classification
                const rowContent = (
                  <>
                    <div className="flex items-center justify-between gap-2.5">
                      <span className="text-[14.5px] font-bold text-ink">
                        {ins.occurredAt ? formatDateTime(ins.occurredAt) : 'Data não informada'}
                      </span>
                      <InspectionStatusBadge status={ins.status} />
                    </div>
                    <div className="flex flex-wrap gap-3 text-[13.5px] text-ink-muted">
                      <span>{ins.operationMode === 'CAMPO' ? 'Campo' : 'Transporte'}</span>
                      {score != null && <span>Score {formatScore(score)}</span>}
                      {classification && <span>{classificationLabel(classification)}</span>}
                    </div>
                  </>
                )
                return (
                  <li key={ins.id} className="border-b border-line py-3 last:border-b-0 last:pb-0">
                    {canOpenInspection ? (
                      <Link
                        to={`/inspections/${ins.id}`}
                        className="flex flex-col gap-1.5 transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                        aria-label={`Abrir vistoria de ${ins.occurredAt ? formatDateTime(ins.occurredAt) : 'data não informada'}`}
                      >
                        {rowContent}
                      </Link>
                    ) : (
                      // O operador não tem acesso a /inspections/:id (rota do produtor/revisor):
                      // a linha vira leitura pura, sem affordance de link que morreria no gate.
                      <div className="flex flex-col gap-1.5">{rowContent}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </Reveal>
    </section>
  )
}

/**
 * Rótulo pt-BR do aviso de vencimento do selo (S2b). Sinal de estado apenas:
 * o limiar já veio decidido do backend (`expiryWarning`); aqui só formatamos.
 */
function sealExpiryWarningLabel(warning: SealExpiryWarning, validUntil?: string): string {
  if (warning === 'EXPIRING_60D') return 'Selo vence em 2 meses'
  const msRemaining = validUntil ? new Date(validUntil).getTime() - Date.now() : NaN
  if (!Number.isFinite(msRemaining)) return 'Selo vence em 30 dias'
  const days = Math.max(0, Math.ceil(msRemaining / (24 * 60 * 60 * 1000)))
  return `Selo vence em ${days} ${days === 1 ? 'dia' : 'dias'}`
}

function formatTelemetryNumber(value: number | null, suffix = ''): string {
  if (value == null) return '—'
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)}${suffix}`
}

function TelemetryMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] border border-line bg-surface-subtle px-3 py-2.5">
      <p className="m-0 text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">{label}</p>
      <p className="m-0 mt-1 text-[16px] font-bold text-ink">{value}</p>
    </div>
  )
}
