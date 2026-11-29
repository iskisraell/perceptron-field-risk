/**
 * clients-section.tsx — gestão de clientes/orgs (DATA_ADMIN_DEMO, slice S16 · GH #17).
 *
 * Topologia (decisão do dono 2026-08-22): orgs FARM/COOPERATIVA são CLIENTES criados
 * pela Sompo; membership liga um usuário já espelhado à org. Consome:
 * - GET  /api/admin/orgs?type=            → tabela de clientes com contagens.
 * - GET  /api/admin/orgs/:id              → detalhe: membros + farms.
 * - POST /api/admin/orgs/:id/members      → atribui usuário existente (v1 sem convite).
 * - PATCH /api/admin/orgs/:id/members/:m  → muda role / remove membro.
 * - GET  /api/admin/users?q=              → picker de usuários espelhados.
 *
 * Consumidor fiel do contrato: nenhum campo inventado; erros do envelope são exibidos.
 */

import { useEffect, useState, type FormEvent } from 'react'
import {
  apiClient,
  isApiError,
  type AdminOrgDetail,
  type AdminOrgListItem,
  type AdminOrgMember,
  type AdminUserItem,
  type MembershipRole,
  type OrgType,
} from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { FieldLabel, Input, Select } from '../ui/Input'

const ORG_TYPE_LABEL: Record<OrgType, string> = {
  SOMPO: 'Sompo',
  FARM: 'Fazenda',
  COOPERATIVA: 'Cooperativa',
}

const ORG_TYPE_TONE: Record<OrgType, ChipTone> = {
  SOMPO: 'brand',
  FARM: 'green',
  COOPERATIVA: 'neutral',
}

const MEMBER_ROLES: MembershipRole[] = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']

const TH_CLS =
  'whitespace-nowrap border-b border-line bg-surface-subtle px-3 py-2 text-left text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink-muted'
const TD_CLS = 'border-b border-line px-3 py-2 align-top text-[13px] text-ink'
const TD_DATE_CLS = 'whitespace-nowrap border-b border-line px-3 py-2 align-top text-[12.5px] text-ink-muted'

interface ClientsSectionProps {
  /** Incrementa quando uma org é criada — recarrega a lista. */
  refreshToken?: number
}

export function ClientsSection({ refreshToken = 0 }: ClientsSectionProps) {
  const [orgs, setOrgs] = useState<AdminOrgListItem[]>([])
  const [typeFilter, setTypeFilter] = useState<OrgType | ''>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminOrgDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const res = await apiClient.admin.listOrgs(typeFilter ? { type: typeFilter } : {})
        if (!cancelled) setOrgs(res.data)
      } catch (err) {
        if (!cancelled) setError(isApiError(err) ? err.message : 'Não foi possível carregar as organizações.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [typeFilter, refreshToken])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let cancelled = false
    async function load() {
      setDetailLoading(true)
      setDetailError(null)
      try {
        const data = await apiClient.admin.getOrg(selectedId as string)
        if (!cancelled) setDetail(data)
      } catch (err) {
        if (!cancelled) setDetailError(isApiError(err) ? err.message : 'Não foi possível carregar o detalhe da organização.')
      } finally {
        if (!cancelled) setDetailLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [selectedId])

  function refreshDetail() {
    setRefreshTick((n) => n + 1)
  }

  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    if (!refreshTick || !selectedId) return
    let cancelled = false
    void apiClient.admin
      .getOrg(selectedId)
      .then((data) => {
        if (!cancelled) setDetail(data)
        return apiClient.admin.listOrgs(typeFilter ? { type: typeFilter } : {})
      })
      .then((res) => {
        if (!cancelled && res) setOrgs(res.data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [refreshTick, selectedId, typeFilter])

  async function handleRemove(member: AdminOrgMember) {
    if (!selectedId) return
    try {
      await apiClient.admin.updateOrgMember(selectedId, member.id, { status: 'REMOVED' })
      refreshDetail()
    } catch (err) {
      setDetailError(isApiError(err) ? err.message : 'Não foi possível remover o membro.')
    }
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-full max-w-[220px]">
          <FieldLabel label="Tipo">
            <Select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as OrgType | '')}
              aria-label="Filtrar por tipo"
            >
              <option value="">Todos</option>
              <option value="SOMPO">Sompo</option>
              <option value="FARM">Fazenda</option>
              <option value="COOPERATIVA">Cooperativa</option>
            </Select>
          </FieldLabel>
        </div>
        <span className="text-[13px] text-ink-muted">
          {loading ? 'Carregando…' : `${orgs.length} organização(ões)`}
        </span>
      </div>

      {error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th className={TH_CLS}>Nome</th>
              <th className={TH_CLS}>Tipo</th>
              <th className={TH_CLS}>CNPJ</th>
              <th className={TH_CLS}>Fazendas</th>
              <th className={TH_CLS}>Equipamentos</th>
              <th className={TH_CLS}>Membros</th>
              <th className={TH_CLS}>Status</th>
              <th className={TH_CLS}>Criada em</th>
            </tr>
          </thead>
          <tbody>
            {!loading && orgs.length === 0 && (
              <tr>
                <td colSpan={8} className="border-b border-line px-3 py-2 text-[13px] text-ink-muted">
                  Nenhuma organização ainda. Crie o primeiro cliente abaixo.
                </td>
              </tr>
            )}
            {orgs.map((o) => (
              <tr
                key={o.id}
                onClick={() => setSelectedId(o.id)}
                className={`cursor-pointer transition hover:bg-surface-subtle ${
                  o.id === selectedId ? 'bg-brand-soft' : ''
                }`}
              >
                <td className={TD_CLS}>{o.name}</td>
                <td className={TD_CLS}>
                  <Chip tone={ORG_TYPE_TONE[o.type]}>{ORG_TYPE_LABEL[o.type]}</Chip>
                </td>
                <td className={TD_CLS}>{o.cnpj}</td>
                <td className={TD_CLS}>{o.counts.farms}</td>
                <td className={TD_CLS}>{o.counts.equipment}</td>
                <td className={TD_CLS}>{o.counts.members}</td>
                <td className={TD_CLS}>{o.status}</td>
                <td className={TD_DATE_CLS}>{formatDateTime(o.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detailError && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {detailError}
        </p>
      )}

      {selectedId && (
        <Card className="flex flex-col gap-4 p-4">
          <h3 className="m-0 text-lg text-ink">
            {detail ? detail.name : detailLoading ? 'Carregando…' : 'Organização'}
          </h3>

          {detail && (
            <>
              <section className="flex flex-col gap-2.5">
                <h4 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Membros ({detail.members.filter((m) => m.status === 'ACTIVE').length} ativos)
                </h4>
                <AssignMemberForm
                  orgId={detail.id}
                  existing={detail.members}
                  onAssigned={() => refreshDetail()}
                  onError={(msg) => setDetailError(msg)}
                />
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr>
                        <th className={TH_CLS}>Usuário</th>
                        <th className={TH_CLS}>E-mail</th>
                        <th className={TH_CLS}>Role</th>
                        <th className={TH_CLS}>Status</th>
                        <th className={TH_CLS}>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.members.length === 0 && (
                        <tr>
                          <td colSpan={5} className="border-b border-line px-3 py-2 text-[13px] text-ink-muted">
                            Nenhum membro atribuído ainda.
                          </td>
                        </tr>
                      )}
                      {detail.members.map((m) => (
                        <tr key={m.id}>
                          <td className={TD_CLS}>{m.user.name}</td>
                          <td className={TD_CLS}>{m.user.email}</td>
                          <td className={TD_CLS}>
                            <MemberRoleSelect
                              orgId={detail.id}
                              member={m}
                              onUpdated={() => refreshDetail()}
                              onError={(msg) => setDetailError(msg)}
                            />
                          </td>
                          <td className={TD_CLS}>{m.status}</td>
                          <td className={TD_CLS}>
                            {m.status !== 'REMOVED' && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleRemove(m)}
                              >
                                Remover
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="flex flex-col gap-2.5">
                <h4 className="m-0 text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Fazendas ({detail.farms.length})
                </h4>
                {detail.farms.length === 0 ? (
                  <p className="m-0 text-[13px] text-ink-muted">
                    Nenhuma fazenda cadastrada nesta organização.
                  </p>
                ) : (
                  <ul className="m-0 flex flex-col gap-1 pl-[18px] text-sm">
                    {detail.farms.map((f) => (
                      <li key={f.id}>
                        {f.name}
                        <span className="text-ink-muted">
                          {' '}· {f.city}/{f.uf}
                          {f.active ? '' : ' (inativa)'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </Card>
      )}
    </div>
  )
}

function MemberRoleSelect({
  orgId,
  member,
  onUpdated,
  onError,
}: {
  orgId: string
  member: AdminOrgMember
  onUpdated: () => void
  onError: (msg: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const active = member.status === 'ACTIVE'

  return (
    <Select
      className="min-w-[140px]"
      value={member.role}
      disabled={!active || saving}
      aria-label={`Role de ${member.user.email}`}
      onChange={async (e) => {
        const role = e.target.value as MembershipRole
        setSaving(true)
        try {
          await apiClient.admin.updateOrgMember(orgId, member.id, { role })
          onUpdated()
        } catch (err) {
          onError(isApiError(err) ? err.message : 'Não foi possível alterar a role.')
        } finally {
          setSaving(false)
        }
      }}
    >
      {(active ? MEMBER_ROLES : ([member.role] as MembershipRole[])).map((r) => (
        <option key={r} value={r}>
          {r}
        </option>
      ))}
    </Select>
  )
}

function AssignMemberForm({
  orgId,
  existing,
  onAssigned,
  onError,
}: {
  orgId: string
  existing: AdminOrgMember[]
  onAssigned: () => void
  onError: (msg: string) => void
}) {
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<AdminUserItem[]>([])
  const [searching, setSearching] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [role, setRole] = useState<MembershipRole>('MEMBER')
  const [assigning, setAssigning] = useState(false)

  const assignedIds = new Set(existing.filter((m) => m.status !== 'REMOVED').map((m) => m.user.id))

  async function doSearch() {
    setSearching(true)
    try {
      const res = await apiClient.admin.listUsers(term.trim() ? { q: term.trim(), pageSize: 10 } : { pageSize: 10 })
      setResults(res.data)
      setUserId(null)
    } catch (err) {
      onError(isApiError(err) ? err.message : 'Não foi possível buscar usuários.')
    } finally {
      setSearching(false)
    }
  }

  async function assign(e: FormEvent) {
    e.preventDefault()
    if (!userId) return
    setAssigning(true)
    try {
      await apiClient.admin.addOrgMember(orgId, { userId, role })
      setUserId(null)
      setResults([])
      setTerm('')
      onAssigned()
    } catch (err) {
      onError(isApiError(err) ? err.message : 'Não foi possível atribuir o usuário.')
    } finally {
      setAssigning(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-[10px] border border-dashed border-line p-3.5"
      onSubmit={(e) => void assign(e)}
    >
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="min-w-[280px] flex-1">
          <FieldLabel label="Buscar usuário espelhado (email ou nome)">
            <Input
              placeholder="Ex.: israel@…"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              aria-label="Buscar usuário"
            />
          </FieldLabel>
        </div>
        <Button type="button" variant="ghost" disabled={searching} onClick={() => void doSearch()}>
          {searching ? 'Buscando…' : 'Buscar'}
        </Button>
      </div>

      {results.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {results.map((u) => {
            const taken = assignedIds.has(u.id) || !u.active
            return (
              <li key={u.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-[8px] border border-line bg-transparent px-2.5 py-2 text-left text-ink transition hover:border-ink hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={taken}
                  onClick={() => setUserId(u.id)}
                  title={taken ? 'Já atribuído ou inativo' : undefined}
                >
                  <strong>{u.name}</strong>
                  <span className="text-[13px] text-ink-muted">{u.email}</span>
                  <span className="text-[13px] text-ink-muted">
                    {' '}· {u.platformRole}
                    {u.active ? '' : ' · inativo'}
                    {assignedIds.has(u.id) ? ' · já na org' : ''}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-[160px]">
          <FieldLabel label="Role">
            <Select
              value={role}
              onChange={(e) => setRole(e.target.value as MembershipRole)}
              aria-label="Role do novo membro"
            >
              {MEMBER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </FieldLabel>
        </div>
        <Button type="submit" disabled={!userId || assigning}>
          {assigning ? 'Atribuindo…' : 'Atribuir à organização'}
        </Button>
      </div>
    </form>
  )
}
