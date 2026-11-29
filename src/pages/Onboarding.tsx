/**
 * Onboarding.tsx — cadastro guiado do primeiro acesso (ADR-0006).
 *
 * Roda FORA do AppShell (como o dossiê público): qualquer sessão autenticada
 * acessa, inclusive quem ainda não tem role no claim. O estado nunca é inferido
 * de lista vazia: a fonte de verdade é `GET /api/onboarding/status`.
 *
 * Fluxo do produtor: introdução (o produto se apresenta) -> papel -> fazenda
 * (endereço + cerca operacional) -> primeiro equipamento -> tem outra fazenda?
 * -> pronto. Papéis com aprovação (operador, analista, console) param em
 * "pedido enviado" e o admin decide no console.
 */
import { useAuth, useUser } from '@clerk/react'
import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import { GeofenceEditor } from '../components/geofence/GeofenceEditor'
import { EquipmentStep } from '../components/onboarding/EquipmentStep'
import { homeForRole } from '../components/shell/nav-config'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Chip } from '../components/ui/Chip'
import { Icon, type IconName } from '../components/ui/Icon'
import { FieldLabel, Input } from '../components/ui/Input'
import { Reveal } from '../components/ui/Reveal'
import { apiClient, isApiError, type OnboardingStatus, type RequestableRole } from '../lib/api'
import { LANDING, ONBOARDING, ONBOARDING_EQUIP } from '../lib/copy'
import { formatCep, lookupCep, normalizeCep } from '../lib/geocode'

type Step = 'intro' | 'role' | 'awaiting' | 'farm' | 'fence' | 'equipment' | 'more' | 'done'

const FLOW_STEPS: Array<{ id: Step; label: string }> = [
  { id: 'role', label: 'Perfil' },
  { id: 'farm', label: 'Fazenda' },
  { id: 'fence', label: 'Cerca' },
  { id: 'equipment', label: 'Equipamento' },
]

const INTRO_ICONS: IconName[] = ['swap_horiz', 'monitoring', 'verified']

const ROLE_OPTIONS: Array<{
  role: RequestableRole | 'RURAL_USER'
  icon: IconName
  title: string
  desc: string
  chip: string | null
}> = [
  { role: 'RURAL_USER', icon: 'agriculture', title: ONBOARDING.papelProdutor, desc: ONBOARDING.papelProdutorDesc, chip: ONBOARDING.comecarAgora },
  { role: 'FIELD_OPERATOR', icon: 'build', title: ONBOARDING.papelOperador, desc: ONBOARDING.papelOperadorDesc, chip: ONBOARDING.aprovacaoNecessaria },
  { role: 'SOMPO_REVIEWER', icon: 'fact_check', title: ONBOARDING.papelAnalista, desc: ONBOARDING.papelAnalistaDesc, chip: ONBOARDING.aprovacaoNecessaria },
  { role: 'DATA_ADMIN_DEMO', icon: 'terminal', title: ONBOARDING.papelConsole, desc: ONBOARDING.papelConsoleDesc, chip: ONBOARDING.aprovacaoNecessaria },
]

const REQUESTABLE_LABEL: Record<RequestableRole, string> = {
  FIELD_OPERATOR: ONBOARDING.papelOperador,
  SOMPO_REVIEWER: ONBOARDING.papelAnalista,
  DATA_ADMIN_DEMO: ONBOARDING.papelConsole,
}

function BrandBar({ progressLabel }: { progressLabel?: string }) {
  return (
    <header className="mx-auto flex w-full max-w-[960px] items-center justify-between gap-4 px-4 pt-5 sm:px-6">
      <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-brand">
        <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-brand-site" />
        {ONBOARDING.eyebrow}
      </span>
      {progressLabel && <span className="text-[12.5px] font-bold text-ink-muted">{progressLabel}</span>}
    </header>
  )
}

function StepProgress({ current }: { current: number }) {
  return (
    <div className="mb-5 flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={FLOW_STEPS.length} aria-valuenow={current + 1} aria-label="Progresso do cadastro">
      {FLOW_STEPS.map((step, index) => (
        <span
          key={step.id}
          className={`h-1.5 flex-1 rounded-full transition-colors ${index <= current ? 'bg-brand-site' : 'bg-line'}`}
        />
      ))}
    </div>
  )
}

export function Onboarding() {
  const { getToken } = useAuth()
  const { user } = useUser()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const addingAnotherFarm = params.get('novo') === '1'

  const [status, setStatus] = useState<OnboardingStatus | null>(null)
  const [statusError, setStatusError] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [finished, setFinished] = useState(false)

  const [selectedRole, setSelectedRole] = useState<RequestableRole | 'RURAL_USER' | null>(null)
  const [roleNote, setRoleNote] = useState('')
  const [sending, setSending] = useState(false)

  const [farmForm, setFarmForm] = useState({ name: '', cep: '', city: '', uf: '', cropType: '' })
  const [cepState, setCepState] = useState<'idle' | 'loading' | 'done' | 'missing'>('idle')
  const [farmCoords, setFarmCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [createdFarm, setCreatedFarm] = useState<{ id: string; name: string; lat: number | null; lng: number | null } | null>(null)
  const [farmsCount, setFarmsCount] = useState(0)
  const [fenceSaved, setFenceSaved] = useState(false)

  const [equipmentCount, setEquipmentCount] = useState(0)
  const [equipmentPromptDone, setEquipmentPromptDone] = useState(false)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadTried, setReloadTried] = useState(false)

  async function loadStatus() {
    setStatusError(false)
    try {
      const next = await apiClient.onboarding.status()
      setStatus(next)
      setFarmsCount(next.farmsCount)
      return next
    } catch {
      setStatusError(true)
      return null
    }
  }

  useEffect(() => {
    void loadStatus()
  }, [])

  // Deriva o passo inicial do estado REAL do servidor (nunca de lista vazia).
  useEffect(() => {
    if (!status || step !== null) return
    if (status.state === 'AWAITING_ROLE_APPROVAL') setStep('awaiting')
    else if (status.state === 'NEEDS_FARM') setStep('farm')
    else if (status.state === 'READY' && addingAnotherFarm) setStep('farm')
    else setStep('intro')
  }, [status, step, addingAnotherFarm])

  // CEP: busca automática ao completar 8 dígitos (BrasilAPI), com preenchimento de cidade/UF.
  useEffect(() => {
    const digits = normalizeCep(farmForm.cep)
    if (digits.length !== 8) {
      setCepState('idle')
      return
    }
    const controller = new AbortController()
    setCepState('loading')
    lookupCep(digits, controller.signal)
      .then((result) => {
        if (!result) {
          setCepState('missing')
          return
        }
        setFarmForm((current) => ({
          ...current,
          city: result.city || current.city,
          uf: result.uf || current.uf,
        }))
        setFarmCoords(result.lat != null && result.lng != null ? { lat: result.lat, lng: result.lng } : null)
        setCepState('done')
      })
      .catch(() => setCepState('missing'))
    return () => controller.abort()
  }, [farmForm.cep])

  // JWT já com role, metadata do Clerk atrasada: recarrega uma vez antes do redirect.
  useEffect(() => {
    if (status?.state === 'READY' && user && !user.publicMetadata?.role && !reloadTried) {
      setReloadTried(true)
      void user.reload()
    }
  }, [status, user, reloadTried])

  if (statusError) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-[560px] flex-col items-center justify-center gap-4 px-6 text-center">
        <Icon name="error" className="text-[28px] text-danger" />
        <p className="m-0 text-[15px] font-bold text-ink">{ONBOARDING.erroStatus}</p>
        <Button onClick={() => void loadStatus()}>{ONBOARDING.tentarDeNovo}</Button>
      </main>
    )
  }

  if (!status || step === null) {
    return (
      <main className="flex min-h-screen items-center justify-center gap-3 bg-canvas px-6 text-ink-muted">
        <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent" />
        {ONBOARDING.carregando}
      </main>
    )
  }

  // Cadastro completo: quem não veio adicionar outra fazenda vai direto para a home da role.
  // Se o JWT já tem a role mas a metadata do usuário ainda não, recarrega uma vez
  // antes de redirecionar (evita pular o AppShell de volta para cá).
  if (status.state === 'READY' && !finished && step !== 'done' && !addingAnotherFarm) {
    if (user && !user.publicMetadata?.role) {
      if (!reloadTried) {
        return (
          <main className="flex min-h-screen items-center justify-center gap-3 bg-canvas px-6 text-ink-muted">
            <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-brand-site border-t-transparent" />
            {ONBOARDING.carregando}
          </main>
        )
      }
      // Metadata persistente atrasada: uma recarga cheia hidrata o Clerk sem loop de rotas.
      const home = homeForRole(status.role) ?? '/'
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
          <span className="grid size-12 place-items-center rounded-[14px] bg-success-soft text-success-dark">
            <Icon name="check_circle" className="text-[26px]" />
          </span>
          <p className="m-0 max-w-[420px] text-[15px] leading-relaxed text-ink-muted">
            Seu acesso já está pronto. Atualize para continuar.
          </p>
          <Button size="lg" onClick={() => window.location.assign(home)}>
            {ONBOARDING.continuar}
          </Button>
        </main>
      )
    }
    return <Navigate to={homeForRole(status.role) ?? '/'} replace />
  }

  async function handleProducer() {
    setBusy(true)
    setError(null)
    try {
      await apiClient.onboarding.bootstrap()
      // O claim é escrito server-side; recarrega o usuário e força um token novo
      // para as próximas chamadas já enxergarem RURAL_USER.
      await user?.reload()
      await getToken({ skipCache: true })
      setStep('farm')
    } catch (err) {
      setError(isApiError(err) ? err.message : ONBOARDING.erroGenerico)
    } finally {
      setBusy(false)
    }
  }

  async function handleRequestRole() {
    if (!selectedRole || selectedRole === 'RURAL_USER') return
    setSending(true)
    setError(null)
    try {
      await apiClient.onboarding.requestRole({
        requestedRole: selectedRole,
        note: roleNote.trim() || undefined,
      })
      setStep('awaiting')
    } catch (err) {
      setError(isApiError(err) ? err.message : ONBOARDING.erroGenerico)
    } finally {
      setSending(false)
    }
  }

  async function handleSaveFarm() {
    const name = farmForm.name.trim()
    const city = farmForm.city.trim()
    const uf = farmForm.uf.trim().toUpperCase()
    if (!name || !city || uf.length !== 2) {
      setError('Preencha o nome, a cidade e o UF da fazenda.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const farm = await apiClient.farms.create({
        name,
        city,
        uf,
        cep: normalizeCep(farmForm.cep) || undefined,
        cropType: farmForm.cropType.trim() || undefined,
        lat: farmCoords?.lat,
        lng: farmCoords?.lng,
      })
      setCreatedFarm({
        id: farm.id,
        name: farm.name,
        lat: farm.lat ?? farmCoords?.lat ?? null,
        lng: farm.lng ?? farmCoords?.lng ?? null,
      })
      setFarmsCount((count) => count + 1)
      setFarmForm({ name: '', cep: '', city: '', uf: '', cropType: '' })
      setFarmCoords(null)
      setCepState('idle')
      setFenceSaved(false)
      setEquipmentPromptDone(false)
      setStep('fence')
    } catch (err) {
      setError(isApiError(err) ? err.message : ONBOARDING.erroGenerico)
    } finally {
      setBusy(false)
    }
  }

  async function handleCheckApproval() {
    setBusy(true)
    setError(null)
    try {
      await user?.reload()
      await getToken({ skipCache: true })
      const next = await loadStatus()
      if (next && next.state === 'AWAITING_ROLE_APPROVAL') setError(ONBOARDING.aguardandoAinda)
    } catch {
      setError(ONBOARDING.erroGenerico)
    } finally {
      setBusy(false)
    }
  }

  const currentFlowIndex = FLOW_STEPS.findIndex((flowStep) => flowStep.id === (step === 'more' ? 'equipment' : step))
  const progressLabel =
    currentFlowIndex >= 0 ? `Etapa ${currentFlowIndex + 1} de ${FLOW_STEPS.length}` : undefined

  const errorBanner = error && (
    <p role="alert" className="m-0 text-[13.5px] font-semibold leading-relaxed text-danger-dark">
      {error}
    </p>
  )

  return (
    <div className="min-h-screen bg-canvas pb-16">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -right-40 -top-60 size-[560px] rounded-full bg-[radial-gradient(circle,rgba(223,8,42,0.10)_0%,rgba(223,8,42,0)_62%)]"
      />
      <BrandBar progressLabel={progressLabel} />

      <main className="relative mx-auto w-full max-w-[960px] px-4 pt-8 sm:px-6">
        {step === 'intro' && (
          <Reveal>
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-brand">{ONBOARDING.bemVindo}</p>
            <h1 className="max-w-[720px] text-[clamp(30px,5.4vw,52px)] font-extrabold leading-[1.02] tracking-[-0.03em] text-ink">
              {ONBOARDING.introTitulo}
            </h1>
            <p className="mt-5 max-w-[600px] text-[16.5px] leading-[1.65] text-ink-muted">{ONBOARDING.introLead}</p>

            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {LANDING.cards.map((card, index) => (
                <Reveal key={card.titulo} delay={0.08 + index * 0.06} className="h-full">
                  <Card className="flex h-full flex-col p-5">
                    <span className="mb-3 inline-grid size-10 place-items-center rounded-[12px] bg-brand-soft text-brand">
                      <Icon name={INTRO_ICONS[index] ?? 'check'} className="text-[20px]" />
                    </span>
                    <h2 className="mb-1.5 text-[16px] font-extrabold tracking-tight text-ink">{card.titulo}</h2>
                    <p className="m-0 text-[13.5px] leading-[1.6] text-ink-muted">{card.texto}</p>
                  </Card>
                </Reveal>
              ))}
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={() => setStep('role')}>
                {ONBOARDING.comecar}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
              <span className="text-[13px] text-ink-soft">{LANDING.trustNote}</span>
            </div>
          </Reveal>
        )}

        {step === 'role' && (
          <div className="mx-auto max-w-[720px]">
            <StepProgress current={0} />
            <h1 className="m-0 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {ONBOARDING.papelTitulo}
            </h1>
            <p className="m-0 mt-3 text-[15px] leading-[1.6] text-ink-muted">{ONBOARDING.papelLead}</p>

            <div className="mt-6 flex flex-col gap-3">
              {ROLE_OPTIONS.map((option) => {
                const selected = selectedRole === option.role
                return (
                  <button
                    key={option.role}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setSelectedRole(option.role)
                      setError(null)
                    }}
                    className="w-full text-left"
                  >
                    <Card
                      hover
                      className={`flex items-center gap-4 p-4 sm:p-5 ${selected ? 'border-brand-site ring-4 ring-brand-soft' : ''}`}
                    >
                      <span className="grid size-11 shrink-0 place-items-center rounded-[13px] bg-brand-soft text-brand">
                        <Icon name={option.icon} className="text-[22px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <strong className="text-[15.5px] font-extrabold text-ink">{option.title}</strong>
                          {option.chip && <Chip tone={option.role === 'RURAL_USER' ? 'green' : 'neutral'}>{option.chip}</Chip>}
                        </span>
                        <span className="mt-0.5 block text-[13.5px] leading-[1.55] text-ink-muted">{option.desc}</span>
                      </span>
                      <Icon
                        name={selected ? 'check_circle' : 'chevron_right'}
                        className={`shrink-0 text-[22px] ${selected ? 'text-brand-site' : 'text-ink-soft'}`}
                      />
                    </Card>
                  </button>
                )
              })}
            </div>

            {selectedRole && selectedRole !== 'RURAL_USER' && (
              <div className="mt-4 max-w-[480px]">
                <FieldLabel label={ONBOARDING.notaPedido}>
                  <Input
                    value={roleNote}
                    maxLength={500}
                    placeholder={ONBOARDING.notaPedidoPlaceholder}
                    onChange={(event) => setRoleNote(event.target.value)}
                  />
                </FieldLabel>
              </div>
            )}

            {errorBanner && <div className="mt-4">{errorBanner}</div>}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button variant="ghost" onClick={() => setStep('intro')}>
                <Icon name="chevron_left" className="text-[18px]" />
                {ONBOARDING.voltarInicio}
              </Button>
              <Button
                size="lg"
                disabled={!selectedRole || busy || sending}
                onClick={() => {
                  if (selectedRole === 'RURAL_USER') void handleProducer()
                  else void handleRequestRole()
                }}
              >
                {sending ? ONBOARDING.enviandoPedido : busy ? ONBOARDING.carregando : selectedRole === 'RURAL_USER' ? ONBOARDING.comecar : ONBOARDING.pedirAcesso}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
            </div>
          </div>
        )}

        {step === 'awaiting' && (
          <div className="mx-auto max-w-[560px] text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-[16px] bg-warning-soft text-warning-dark">
              <Icon name="schedule" className="text-[28px]" />
            </span>
            <h1 className="m-0 mt-4 text-[clamp(24px,4vw,34px)] font-extrabold tracking-[-0.02em] text-ink">
              {ONBOARDING.aguardandoTitulo}
            </h1>
            <p className="m-0 mt-3 text-[15px] leading-[1.65] text-ink-muted">
              {ONBOARDING.aguardandoLead}
              {status.pendingRoleRequest && (
                <>
                  {' '}
                  <strong className="font-bold text-ink">
                    {REQUESTABLE_LABEL[status.pendingRoleRequest.requestedRole]}
                  </strong>
                </>
              )}
            </p>
            {errorBanner && <div className="mt-4 flex justify-center">{errorBanner}</div>}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button disabled={busy} onClick={() => void handleCheckApproval()}>
                {busy ? ONBOARDING.carregando : ONBOARDING.aguardandoVerificar}
              </Button>
              <Button variant="ghost" to="/">
                {ONBOARDING.voltarInicio}
              </Button>
            </div>
          </div>
        )}

        {step === 'farm' && (
          <div className="mx-auto max-w-[640px]">
            <StepProgress current={1} />
            <h1 className="m-0 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {farmsCount > 0 ? ONBOARDING.fazendaTituloExtra : ONBOARDING.fazendaTitulo}
            </h1>
            <p className="m-0 mt-3 text-[15px] leading-[1.6] text-ink-muted">{ONBOARDING.fazendaLead}</p>

            <Card className="mt-6 p-4 sm:p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <FieldLabel label={ONBOARDING.nomeFazenda}>
                    <Input
                      value={farmForm.name}
                      placeholder={ONBOARDING.nomeFazendaPlaceholder}
                      autoComplete="off"
                      onChange={(event) => setFarmForm((current) => ({ ...current, name: event.target.value }))}
                    />
                  </FieldLabel>
                </div>
                <FieldLabel label={ONBOARDING.cep}>
                  <Input
                    value={formatCep(farmForm.cep)}
                    placeholder="00000-000"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    onChange={(event) => setFarmForm((current) => ({ ...current, cep: normalizeCep(event.target.value) }))}
                  />
                </FieldLabel>
                <div aria-live="polite" className="self-end text-[12.5px] font-semibold text-ink-muted">
                  {cepState === 'loading' && ONBOARDING.cepBuscando}
                  {cepState === 'missing' && ONBOARDING.cepNaoEncontrado}
                  {cepState === 'done' && 'Endereço encontrado. Confira cidade e UF.'}
                </div>
                <FieldLabel label={ONBOARDING.cidade}>
                  <Input
                    value={farmForm.city}
                    autoComplete="address-level2"
                    onChange={(event) => setFarmForm((current) => ({ ...current, city: event.target.value }))}
                  />
                </FieldLabel>
                <FieldLabel label={ONBOARDING.uf}>
                  <Input
                    value={farmForm.uf}
                    maxLength={2}
                    autoComplete="address-level1"
                    onChange={(event) => setFarmForm((current) => ({ ...current, uf: event.target.value.toUpperCase() }))}
                  />
                </FieldLabel>
                <div className="sm:col-span-2">
                  <FieldLabel label={ONBOARDING.cultura}>
                    <Input
                      value={farmForm.cropType}
                      placeholder={ONBOARDING.culturaPlaceholder}
                      onChange={(event) => setFarmForm((current) => ({ ...current, cropType: event.target.value }))}
                    />
                  </FieldLabel>
                </div>
              </div>
            </Card>

            {errorBanner && <div className="mt-4">{errorBanner}</div>}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={busy} onClick={() => void handleSaveFarm()}>
                {busy ? ONBOARDING.salvandoFazenda : ONBOARDING.salvarFazenda}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
              {farmsCount > 0 && (
                <Button variant="ghost" disabled={busy} onClick={() => setStep('more')}>
                  {ONBOARDING.voltar}
                </Button>
              )}
            </div>
          </div>
        )}

        {step === 'fence' && createdFarm && (
          <div className="mx-auto max-w-[860px]">
            <StepProgress current={2} />
            <h1 className="m-0 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {ONBOARDING.cercaTitulo}
            </h1>
            <p className="m-0 mt-3 max-w-[640px] text-[15px] leading-[1.6] text-ink-muted">{ONBOARDING.cercaLead}</p>

            <div className="mt-6">
              <GeofenceEditor
                key={createdFarm.id}
                farmId={createdFarm.id}
                farmName={createdFarm.name}
                center={createdFarm.lat != null && createdFarm.lng != null ? { lat: createdFarm.lat, lng: createdFarm.lng } : farmCoords}
                polygon={null}
                heightClass="h-[380px] sm:h-[460px]"
                onSaved={() => setFenceSaved(true)}
              />
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={() => setStep(equipmentPromptDone ? 'more' : 'equipment')}>
                {ONBOARDING.cercaContinuar}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
              {!fenceSaved && (
                <Button variant="ghost" onClick={() => setStep(equipmentPromptDone ? 'more' : 'equipment')}>
                  {ONBOARDING.cercaPular}
                </Button>
              )}
            </div>
            {!fenceSaved && (
              <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">
                A fazenda fica como cerca pendente. Você pode desenhar depois em Configurações.
              </p>
            )}
          </div>
        )}

        {step === 'equipment' && createdFarm && (
          <div>
            <div className="mx-auto max-w-[720px]">
              <StepProgress current={3} />
            </div>
            <EquipmentStep
              key={createdFarm.id}
              farm={{ id: createdFarm.id, name: createdFarm.name }}
              onCreated={(count) => setEquipmentCount((total) => total + count)}
              onContinue={() => {
                setEquipmentPromptDone(true)
                setError(null)
                setStep('more')
              }}
              onSkip={() => {
                setEquipmentPromptDone(true)
                setError(null)
                setStep('more')
              }}
            />
          </div>
        )}

        {step === 'more' && (
          <div className="mx-auto max-w-[640px] text-center">
            <StepProgress current={3} />
            <h1 className="m-0 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {ONBOARDING.maisFazendaTitulo}
            </h1>
            <p className="m-0 mt-3 text-[15px] leading-[1.6] text-ink-muted">{ONBOARDING.maisFazendaLead}</p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button
                size="lg"
                onClick={() => {
                  setError(null)
                  setStep('farm')
                }}
              >
                <Icon name="add" className="text-[18px]" />
                {ONBOARDING.adicionarFazenda}
              </Button>
              <Button
                size="lg"
                variant="outline"
                onClick={() => {
                  setFinished(true)
                  setStep('done')
                }}
              >
                {ONBOARDING.concluir}
              </Button>
            </div>
            {createdFarm && (
              <div className="mt-3 flex justify-center">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setError(null)
                    setStep('equipment')
                  }}
                >
                  <Icon name="edit" className="text-[18px]" />
                  {ONBOARDING_EQUIP.revisarEquipamentos}
                </Button>
              </div>
            )}
          </div>
        )}

        {step === 'done' && (
          <div className="mx-auto max-w-[640px] text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-[16px] bg-success-soft text-success-dark">
              <Icon name="check_circle" className="text-[28px]" />
            </span>
            <h1 className="m-0 mt-4 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {ONBOARDING.prontoTitulo}
            </h1>
            <p className="m-0 mt-3 text-[15px] leading-[1.65] text-ink-muted">{ONBOARDING.prontoLead}</p>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <Card className="p-4 text-left">
                <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-ink-soft">{ONBOARDING.resumoFazendas}</span>
                <strong className="mt-1 block text-[26px] font-extrabold text-ink">{farmsCount}</strong>
              </Card>
              <Card className="p-4 text-left">
                <span className="text-[12px] font-bold uppercase tracking-[0.08em] text-ink-soft">{ONBOARDING.resumoEquipamentos}</span>
                <strong className="mt-1 block text-[26px] font-extrabold text-ink">{equipmentCount}</strong>
              </Card>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button size="lg" onClick={() => navigate('/dashboard')}>
                {ONBOARDING.irParaPainel}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
              <Button size="lg" variant="outline" onClick={() => navigate('/wizard')}>
                {ONBOARDING.primeiraVistoria}
              </Button>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
