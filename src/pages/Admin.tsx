/**
 * Admin.tsx — console técnico (DATA_ADMIN_DEMO, spec UX §6).
 *
 * Consome (api-contract §10.5):
 * - GET /api/admin/overview                  → cards de stats + health de workers/fila.
 * - GET /api/admin/logs                      → audit_log filtrado e paginado (LogTable).
 * - POST /api/admin/evidence/:id/reprocess   → re-enfileira evidência FAILED (ReprocessPanel).
 * - GET/POST/PATCH /api/admin/orgs[...]      → gestão de clientes + membros (ClientsSection, S16).
 * - POST /api/admin/reset                    → reset de sandbox — SOMENTE NODE_ENV !== 'production'.
 *
 * O frontend é consumidor fiel: exibe os fatos que o backend expõe e envia exatamente
 * os campos do contrato. Nenhum campo de julgamento de IA é montado aqui.
 *
 * O reset é destrutivo e só aparece em builds de desenvolvimento (`import.meta.env.DEV`);
 * em produção o backend nem monta a rota (api-contract §10.5) — a UI esconde o botão.
 */

import { useEffect, useState, type ReactNode } from 'react'
import {
  apiClient,
  isApiError,
  type AdminLogEntry,
  type AdminLogsParams,
  type AdminOverview,
} from '../lib/api'
import { formatDateTime } from '../lib/format'
import { ASSIGNMENTS, SEALS } from '../lib/copy'
import { LogTable, type LogFilters } from '../components/admin/log-table'
import { ReprocessPanel } from '../components/admin/reprocess-panel'
import { OrgBootstrapForm } from '../components/admin/org-bootstrap-form'
import { ClientsSection } from '../components/admin/clients-section'
import { RoleRequestsSection } from '../components/admin/role-requests-section'
import { SealsSection } from '../components/admin/seals-section'
import { AssignmentsSection } from '../components/admin/assignments-section'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Icon } from '../components/ui/Icon'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'

const PAGE_SIZE = 20
const EMPTY_FILTERS: LogFilters = { entityType: '', entityId: '', actorId: '', action: '' }

const SUMMARY_ITEMS: Array<{ key: keyof AdminOverview['counts']; label: string }> = [
  { key: 'inspections', label: 'Vistorias' },
  { key: 'pendingReview', label: 'Em revisão' },
  { key: 'evidenceAssets', label: 'Evidências' },
  { key: 'equipment', label: 'Equipamentos' },
  { key: 'equipmentProfiles', label: 'Perfis' },
  { key: 'seals', label: 'Selos' },
]

const DANGER_BTN_CLS =
  'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-danger bg-transparent px-6 text-[15px] font-bold text-danger transition-all duration-200 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50'

function AdminSection({
  title,
  danger = false,
  id,
  children,
}: {
  title: string
  danger?: boolean
  /** Âncora para a navegação (`/admin#logs` etc.) com respiro para o header fixo. */
  id?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-3.5">
      <h2
        className={`m-0 border-b pb-2 text-[15px] font-extrabold uppercase tracking-[0.1em] ${
          danger ? 'border-danger text-danger' : 'border-line text-ink-muted'
        }`}
      >
        {title}
      </h2>
      {children}
    </section>
  )
}

function WorkerItem({
  label,
  value,
  alignEnd = false,
}: {
  label: string
  value: string
  alignEnd?: boolean
}) {
  return (
    <div className={`flex flex-col gap-1 ${alignEnd ? 'sm:ml-auto sm:text-right' : ''}`}>
      <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-ink-muted">
        {label}
      </span>
      <span className="text-sm font-bold text-ink">{value}</span>
    </div>
  )
}

export function Admin() {
  // ---- §6.1 Overview ----
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  // ---- §6.2 Logs de auditoria ----
  const [logs, setLogs] = useState<AdminLogEntry[]>([])
  const [logsTotal, setLogsTotal] = useState(0)
  const [logsPage, setLogsPage] = useState(1)
  const [logsHasMore, setLogsHasMore] = useState(false)
  const [filters, setFilters] = useState<LogFilters>(EMPTY_FILTERS)
  const [logsLoading, setLogsLoading] = useState(true)
  const [logsError, setLogsError] = useState<string | null>(null)

  // ---- §6.5 Reset da sandbox ----
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)
  const [resetBanner, setResetBanner] = useState<string | null>(null)

  const [refreshToken, setRefreshToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setOverviewLoading(true)
      setOverviewError(null)
      try {
        const data = await apiClient.admin.overview()
        if (!cancelled) setOverview(data)
      } catch (err) {
        if (!cancelled) {
          setOverviewError(isApiError(err) ? err.message : 'Não foi possível carregar a visão geral do console.')
        }
      } finally {
        if (!cancelled) setOverviewLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [refreshToken])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLogsLoading(true)
      setLogsError(null)
      try {
        const params: AdminLogsParams = { page: logsPage, pageSize: PAGE_SIZE }
        if (filters.entityType.trim()) params.entityType = filters.entityType.trim()
        if (filters.entityId.trim()) params.entityId = filters.entityId.trim()
        if (filters.actorId.trim()) params.actorId = filters.actorId.trim()
        if (filters.action.trim()) params.action = filters.action.trim()
        const res = await apiClient.admin.logs(params)
        if (cancelled) return
        setLogs(res.data)
        setLogsTotal(res.total)
        setLogsHasMore(res.hasMore)
      } catch (err) {
        if (!cancelled) {
          setLogsError(isApiError(err) ? err.message : 'Não foi possível carregar os logs de auditoria.')
        }
      } finally {
        if (!cancelled) setLogsLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [logsPage, filters, refreshToken])

  function refreshAll() {
    setResetBanner(null)
    setRefreshToken((n) => n + 1)
  }

  function handleApplyFilters(next: LogFilters) {
    setFilters(next)
    setLogsPage(1)
  }

  function handleClearFilters() {
    setFilters(EMPTY_FILTERS)
    setLogsPage(1)
  }

  async function handleReset() {
    setResetting(true)
    setResetError(null)
    try {
      await apiClient.admin.reset()
      setResetOpen(false)
      setResetBanner('Área de demonstração resetada. Os dados foram apagados.')
      refreshAll()
    } catch (err) {
      setResetError(isApiError(err) ? err.message : 'Não foi possível resetar a sandbox.')
    } finally {
      setResetting(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(logsTotal / PAGE_SIZE))
  // Em produção (`import.meta.env.DEV === false`) o botão de reset é escondido —
  // o backend não monta `POST /api/admin/reset` com NODE_ENV === 'production'.
  const isDev = import.meta.env.DEV

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Sompo · Console técnico"
        title="Console técnico"
        meta="Operação e auditoria. Visão de backend, não tela de negócio."
        actions={
          <Button to="/" variant="ghost" size="sm">
            <Icon name="arrow_back" className="text-[16px]" />
            Início
          </Button>
        }
      />

      {/* §6.1 — Overview */}
      <Reveal>
        <AdminSection title="Visão geral">
          {overviewError && (
            <p
              className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
              role="alert"
            >
              {overviewError}
            </p>
          )}

          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
            {SUMMARY_ITEMS.map(({ key, label }) => (
              <div
                key={key}
                className="flex flex-col gap-0.5 rounded-[15px] border border-line bg-surface-subtle px-[18px] py-4"
              >
                <span className="text-[30px] font-extrabold leading-none text-ink">
                  {overview ? overview.counts[key] : '·'}
                </span>
                <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  {label}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-x-7 gap-y-3 rounded-[10px] border border-line bg-surface-subtle px-3.5 py-3">
            <WorkerItem
              label="Processamento"
              value={overview ? overview.workers.pipeline : overviewLoading ? 'Carregando…' : '·'}
            />
            <WorkerItem
              label="Análise de evidência"
              value={
                overview
                  ? overview.workers.evidenceAnalysis
                  : overviewLoading
                    ? 'Carregando…'
                    : '·'
              }
            />
            <WorkerItem
              label="Evidências na fila"
              value={
                overview
                  ? String(overview.evidenceByStatus.queued)
                  : overviewLoading
                    ? 'Carregando…'
                    : '·'
              }
            />
            <WorkerItem
              label="Evidências falhadas"
              value={
                overview
                  ? String(overview.evidenceByStatus.failed)
                  : overviewLoading
                    ? 'Carregando…'
                    : '·'
              }
            />
            {overview && (
              <WorkerItem label="Atualizado em" value={formatDateTime(overview.ts)} alignEnd />
            )}
          </div>
        </AdminSection>
      </Reveal>

      {/* §6.2 — Logs de auditoria */}
      <Reveal delay={0.05}>
        <AdminSection title="Auditoria" id="logs">
          <LogTable
            logs={logs}
            loading={logsLoading}
            error={logsError}
            filters={filters}
            total={logsTotal}
            page={logsPage}
            totalPages={totalPages}
            hasMore={logsHasMore}
            onApplyFilters={handleApplyFilters}
            onClearFilters={handleClearFilters}
            onPrevPage={() => setLogsPage((p) => Math.max(1, p - 1))}
            onNextPage={() => setLogsPage((p) => p + 1)}
          />
        </AdminSection>
      </Reveal>

      {/* §6.3 — Re-processamento de evidência */}
      <Reveal delay={0.1}>
        <AdminSection title="Reprocessamento">
          <ReprocessPanel onReprocessed={refreshAll} />
        </AdminSection>
      </Reveal>

      {/* ADR-0006 — Pedidos de papel do onboarding: aprovar escreve o claim no Clerk. */}
      <Reveal delay={0.16}>
        <AdminSection title="Pedidos de acesso" id="pedidos">
          <RoleRequestsSection refreshToken={refreshToken} onDecided={refreshAll} />
        </AdminSection>
      </Reveal>

      {/* S16 — Clientes: criação + atribuição de usuários (topologia 2026-08-22) */}
      <Reveal delay={0.15}>
        <AdminSection title="Clientes" id="clientes">
          <ClientsSection refreshToken={refreshToken} />
          <OrgBootstrapForm onCreated={refreshAll} />
        </AdminSection>
      </Reveal>

      {/* Fase 2 — Gestão de selos: lista ativos e revoga com motivo obrigatório. */}
      <Reveal delay={0.18}>
        <AdminSection title={SEALS.sectionTitle}>
          <SealsSection onRevoked={refreshAll} />
        </AdminSection>
      </Reveal>

      {/* Fase 2 — Atribuição de escopo de revisão a analistas. */}
      <Reveal delay={0.22}>
        <AdminSection title={ASSIGNMENTS.sectionTitle}>
          <AssignmentsSection onAssigned={refreshAll} />
        </AdminSection>
      </Reveal>

      {/* §6.5 — Reset da sandbox (somente dev; o backend não monta a rota em produção) */}
      {isDev && (
        <Reveal delay={0.26}>
          <AdminSection title="Zona de risco" danger>
            {resetBanner && (
              <p
                className="m-0 rounded-[10px] border border-success bg-success-soft px-3.5 py-3 text-[13.5px] text-success-dark"
                role="status"
              >
                {resetBanner}
              </p>
            )}
            {resetError && (
              <p
                className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
                role="alert"
              >
                {resetError}
              </p>
            )}

            <Card className="flex flex-col gap-3 p-4">
              <p className="m-0 text-sm text-ink">
                Apaga os dados do núcleo da sandbox (vistorias, evidências, perfis, selos, logs e
                chaves de idempotência). Ação <strong className="text-danger">irreversível</strong>.
                Use apenas em ambiente de desenvolvimento.
              </p>
              <div>
                <button
                  type="button"
                  className={DANGER_BTN_CLS}
                  onClick={() => {
                    setResetError(null)
                    setResetOpen(true)
                  }}
                >
                  Reset da sandbox
                </button>
              </div>
            </Card>
          </AdminSection>
        </Reveal>
      )}

      {resetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setResetOpen(false)}
        >
          <Card
            className="w-full max-w-md p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="reset-confirm-title" className="m-0 text-lg font-bold text-ink">
              Reset da sandbox?
            </h2>
            <p className="mt-2 text-sm text-ink-muted">
              Todos os dados de demonstração serão apagados. Esta ação é irreversível e fica
              registrada no log de auditoria do servidor.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setResetOpen(false)}
                disabled={resetting}
              >
                Cancelar
              </Button>
              <button
                type="button"
                className={DANGER_BTN_CLS}
                onClick={() => void handleReset()}
                disabled={resetting}
              >
                {resetting ? 'Resetando…' : 'Resetar'}
              </button>
            </div>
          </Card>
        </div>
      )}
    </section>
  )
}
