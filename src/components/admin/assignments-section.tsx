/**
 * assignments-section.tsx — atribuição de escopo a revisor (DATA_ADMIN_DEMO, Fase 2).
 *
 * Consome:
 * - GET  /api/admin/users                → picker de usuários; filtra SOMPO_REVIEWER ativos.
 * - GET  /api/admin/orgs?type=FARM       → orgs cliente (fazendas) para o escopo FARM.
 * - GET  /api/admin/orgs/:id             → fazendas de cada org cliente.
 * - POST /api/reviewer/assignments       → cria o assignment (reviewerUserId = clerkId).
 *
 * Nota de contrato: `reviewerUserId` é o `clerkId` do usuário (o backend resolve via
 * `users.clerkId`). `POST /api/farms` não aceita DATA_ADMIN_DEMO, então as fazendas
 * vêm da rota admin de orgs. PORTFOLIO envia `{ reviewerUserId, scopeType, portfolioOrgId }`
 * (org cliente de referência — P0.3); FARM envia `{ reviewerUserId, scopeType, farmId }`.
 */

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  apiClient,
  isApiError,
  type AdminOrgListItem,
  type AdminUserItem,
  type ReviewerAssignmentRequest,
  type ScopeType,
} from '../../lib/api'
import { ASSIGNMENTS } from '../../lib/copy'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Select } from '../ui/Input'

type AssignmentScope = Extract<ScopeType, 'PORTFOLIO' | 'FARM'>

interface FarmOption {
  farmId: string
  name: string
  orgName: string
}

export interface AssignmentsSectionProps {
  /** Chamado após atribuir — o pai pode refrescar overview/logs. */
  onAssigned?: () => void
}

export function AssignmentsSection({ onAssigned }: AssignmentsSectionProps) {
  // ---- Revisores (SOMPO_REVIEWER ativos) ----
  const [reviewers, setReviewers] = useState<AdminUserItem[]>([])
  const [reviewersLoading, setReviewersLoading] = useState(true)
  const [reviewersError, setReviewersError] = useState<string | null>(null)

  // ---- Fazendas de clientes (escopo FARM) ----
  const [farmOptions, setFarmOptions] = useState<FarmOption[]>([])
  const [farmLoading, setFarmLoading] = useState(true)
  const [farmError, setFarmError] = useState<string | null>(null)

  // ---- Orgs clientes (escopo PORTFOLIO) — FARM/COOPERATIVA de referência ----
  const [portfolioOrgs, setPortfolioOrgs] = useState<AdminOrgListItem[]>([])
  const [portfolioOrgsLoading, setPortfolioOrgsLoading] = useState(true)
  const [portfolioOrgsError, setPortfolioOrgsError] = useState<string | null>(null)

  // ---- Formulário ----
  const [reviewerClerkId, setReviewerClerkId] = useState('')
  const [scopeType, setScopeType] = useState<AssignmentScope>('PORTFOLIO')
  const [farmId, setFarmId] = useState('')
  const [portfolioOrgId, setPortfolioOrgId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setReviewersLoading(true)
      setReviewersError(null)
      try {
        const res = await apiClient.admin.listUsers({ pageSize: 100 })
        if (!cancelled) {
          setReviewers(res.data.filter((u) => u.platformRole === 'SOMPO_REVIEWER' && u.active))
        }
      } catch (err) {
        if (!cancelled) setReviewersError(isApiError(err) ? err.message : 'Não foi possível carregar os analistas.')
      } finally {
        if (!cancelled) setReviewersLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setFarmLoading(true)
      setFarmError(null)
      try {
        const orgsRes = await apiClient.admin.listOrgs({ type: 'FARM', pageSize: 100 })
        const orgs = orgsRes.data
        const details = await Promise.all(orgs.map((o) => apiClient.admin.getOrg(o.id)))
        if (cancelled) return
        const opts: FarmOption[] = []
        details.forEach((d, i) => {
          const orgName = orgs[i]?.name ?? d.name
          for (const f of d.farms) {
            if (!f.active) continue
            opts.push({ farmId: f.id, name: f.name, orgName })
          }
        })
        setFarmOptions(opts)
      } catch (err) {
        if (!cancelled) setFarmError(isApiError(err) ? err.message : 'Não foi possível carregar as fazendas.')
      } finally {
        if (!cancelled) setFarmLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  // Orgs clientes para o escopo PORTFOLIO: FARM/COOPERATIVA com fazendas ativas.
  useEffect(() => {
    let cancelled = false
    async function load() {
      setPortfolioOrgsLoading(true)
      setPortfolioOrgsError(null)
      try {
        const res = await apiClient.admin.listOrgs({ pageSize: 100 })
        if (cancelled) return
        const withFarms = res.data.filter((o) => (o.type === 'FARM' || o.type === 'COOPERATIVA') && o.counts.farms > 0)
        setPortfolioOrgs(withFarms)
      } catch (err) {
        if (!cancelled) setPortfolioOrgsError(isApiError(err) ? err.message : 'Não foi possível carregar as organizações.')
      } finally {
        if (!cancelled) setPortfolioOrgsLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const farmGroups = useMemo(() => {
    const byOrg = new Map<string, FarmOption[]>()
    for (const f of farmOptions) {
      const arr = byOrg.get(f.orgName) ?? []
      arr.push(f)
      byOrg.set(f.orgName, arr)
    }
    return [...byOrg.entries()].map(([orgName, farms]) => ({ orgName, farms }))
  }, [farmOptions])

  const reviewerPlaceholder = reviewersLoading
    ? ASSIGNMENTS.reviewerLoading
    : reviewers.length === 0
      ? ASSIGNMENTS.reviewerEmpty
      : ASSIGNMENTS.reviewerPlaceholder

  const farmPlaceholder = farmLoading
    ? ASSIGNMENTS.farmLoading
    : farmOptions.length === 0
      ? ASSIGNMENTS.farmEmpty
      : ASSIGNMENTS.farmPlaceholder

  const portfolioOrgPlaceholder = portfolioOrgsLoading
    ? ASSIGNMENTS.farmLoading
    : portfolioOrgs.length === 0
      ? ASSIGNMENTS.farmEmpty
      : ASSIGNMENTS.reviewerPlaceholder

  const canSubmit =
    reviewerClerkId !== '' &&
    !submitting &&
    (scopeType === 'PORTFOLIO'
      ? portfolioOrgId !== ''
      : scopeType === 'FARM'
        ? farmId !== ''
        : true)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!reviewerClerkId) {
      setError(ASSIGNMENTS.selecioneAnalista)
      return
    }
    if (scopeType === 'FARM' && !farmId) {
      setError(ASSIGNMENTS.selecioneFazenda)
      return
    }
    if (scopeType === 'PORTFOLIO' && !portfolioOrgId) {
      setError(ASSIGNMENTS.selecioneOrgao)
      return
    }
    setSubmitting(true)
    setError(null)
    setBanner(null)
    try {
      const body: ReviewerAssignmentRequest = {
        reviewerUserId: reviewerClerkId,
        scopeType,
        ...(scopeType === 'FARM' ? { farmId } : {}),
        ...(scopeType === 'PORTFOLIO' ? { portfolioOrgId } : {}),
      }
      await apiClient.reviewer.assign(body)
      setBanner(ASSIGNMENTS.sucesso)
      setFarmId('')
      setPortfolioOrgId('')
      onAssigned?.()
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Não foi possível atribuir o escopo.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3.5 p-4">
      <p className="m-0 text-sm text-ink">{ASSIGNMENTS.desc}</p>

      {banner && (
        <p
          className="m-0 rounded-[10px] border border-success bg-success-soft px-3.5 py-3 text-[13.5px] text-success-dark"
          role="status"
        >
          {banner}
        </p>
      )}

      {(error || reviewersError || farmError || portfolioOrgsError) && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error ?? reviewersError ?? farmError ?? portfolioOrgsError}
        </p>
      )}

      <form
        className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] items-end gap-3"
        onSubmit={(e) => void submit(e)}
      >
        <FieldLabel label={ASSIGNMENTS.reviewerLabel}>
          <Select
            value={reviewerClerkId}
            onChange={(e) => {
              setReviewerClerkId(e.target.value)
              setError(null)
            }}
            disabled={reviewersLoading || reviewers.length === 0 || submitting}
            aria-label={ASSIGNMENTS.reviewerLabel}
          >
            <option value="">{reviewerPlaceholder}</option>
            {reviewers.map((r) => (
              <option key={r.id} value={r.clerkId}>
                {r.name} · {r.email}
              </option>
            ))}
          </Select>
        </FieldLabel>

        <FieldLabel label={ASSIGNMENTS.scopeLabel}>
          <Select
            value={scopeType}
            onChange={(e) => {
              setScopeType(e.target.value as AssignmentScope)
              setFarmId('')
              setPortfolioOrgId('')
              setError(null)
            }}
            disabled={submitting}
            aria-label={ASSIGNMENTS.scopeLabel}
          >
            <option value="PORTFOLIO">{ASSIGNMENTS.scopePortfolio}</option>
            <option value="FARM">{ASSIGNMENTS.scopeFarm}</option>
          </Select>
        </FieldLabel>

        {scopeType === 'FARM' && (
          <FieldLabel label={ASSIGNMENTS.farmLabel}>
            <Select
              value={farmId}
              onChange={(e) => {
                setFarmId(e.target.value)
                setError(null)
              }}
              disabled={farmLoading || farmOptions.length === 0 || submitting}
              aria-label={ASSIGNMENTS.farmLabel}
            >
              <option value="">{farmPlaceholder}</option>
              {farmGroups.map((g) => (
                <optgroup key={g.orgName} label={g.orgName}>
                  {g.farms.map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </FieldLabel>
        )}

        {scopeType === 'PORTFOLIO' && (
          <FieldLabel label={ASSIGNMENTS.portfolioOrgLabel}>
            <Select
              value={portfolioOrgId}
              onChange={(e) => {
                setPortfolioOrgId(e.target.value)
                setError(null)
              }}
              disabled={portfolioOrgsLoading || portfolioOrgs.length === 0 || submitting}
              aria-label={ASSIGNMENTS.portfolioOrgLabel}
            >
              <option value="">{portfolioOrgPlaceholder}</option>
              {portfolioOrgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.type}) · {o.counts.farms} fazenda(s)
                </option>
              ))}
            </Select>
          </FieldLabel>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? ASSIGNMENTS.submitting : ASSIGNMENTS.submit}
          </Button>
        </div>
      </form>
    </Card>
  )
}
