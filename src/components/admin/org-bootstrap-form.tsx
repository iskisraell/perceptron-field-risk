/**
 * org-bootstrap-form.tsx — bootstrap de organização (DATA_ADMIN_DEMO, spec UX §6.5).
 *
 * POST /api/admin/orgs → cria org (SOMPO | FARM | COOPERATIVA) e, opcionalmente, o
 * membership OWNER (fluxo de demonstração). `ownerClerkId` é opcional: sem ele o backend
 * cria a org sem dono vinculado.
 *
 * O frontend é consumidor fiel: envia exatamente os campos do contrato
 * (AdminCreateOrgRequest) e exibe a resposta do backend sem inventar campo.
 */

import { useState, type FormEvent } from 'react'
import {
  apiClient,
  isApiError,
  type AdminCreateOrgRequest,
  type AdminCreateOrgResponse,
} from '../../lib/api'
import { MonoId } from './mono-id'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Input, Select } from '../ui/Input'

export interface OrgBootstrapFormProps {
  /** Chamado após criar a org — o pai pode refrescar overview/logs. */
  onCreated?: (org: AdminCreateOrgResponse) => void
}

const ORG_TYPES: Array<{ value: AdminCreateOrgRequest['type']; label: string }> = [
  { value: 'FARM', label: 'Fazenda (FARM)' },
  { value: 'SOMPO', label: 'Sompo (SOMPO)' },
  { value: 'COOPERATIVA', label: 'Cooperativa (COOPERATIVA)' },
]

export function OrgBootstrapForm({ onCreated }: OrgBootstrapFormProps) {
  const [type, setType] = useState<AdminCreateOrgRequest['type']>('FARM')
  const [name, setName] = useState('')
  const [cnpj, setCnpj] = useState('')
  const [ownerClerkId, setOwnerClerkId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<AdminCreateOrgResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const valid = name.trim().length > 0 && cnpj.trim().length > 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    setSubmitting(true)
    setError(null)
    try {
      const org = await apiClient.admin.createOrg({
        type,
        name: name.trim(),
        cnpj: cnpj.trim(),
        ownerClerkId: ownerClerkId.trim() || undefined,
      })
      setResult(org)
      onCreated?.(org)
      setName('')
      setCnpj('')
      setOwnerClerkId('')
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Não foi possível criar a organização.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3.5 p-4">
      <p className="m-0 text-sm text-ink">
        Cria uma organização (Fazenda, Sompo ou Cooperativa) e, opcionalmente, o vínculo OWNER do
        dono no fluxo de demonstração. Requer a permissão <strong>DATA_ADMIN_DEMO</strong>.
      </p>

      {error && (
        <p
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
          role="alert"
        >
          {error}
        </p>
      )}

      <form
        className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] items-end gap-3"
        onSubmit={(e) => void submit(e)}
      >
        <FieldLabel label="Tipo">
          <Select
            value={type}
            onChange={(e) => setType(e.target.value as AdminCreateOrgRequest['type'])}
          >
            {ORG_TYPES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </FieldLabel>

        <FieldLabel label="Nome da organização">
          <Input
            placeholder="Ex.: Fazenda Santa Clara"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            aria-label="Nome da organização"
          />
        </FieldLabel>

        <FieldLabel label="CNPJ">
          <Input
            placeholder="00.000.000/0000-00"
            value={cnpj}
            onChange={(e) => {
              setCnpj(e.target.value)
              setError(null)
            }}
            aria-label="CNPJ"
          />
        </FieldLabel>

        <FieldLabel label="Owner (Clerk ID, opcional)">
          <Input
            placeholder="user_…"
            value={ownerClerkId}
            onChange={(e) => {
              setOwnerClerkId(e.target.value)
              setError(null)
            }}
            aria-label="Clerk ID do owner (opcional)"
          />
        </FieldLabel>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!valid || submitting}>
            {submitting ? 'Criando…' : 'Criar organização'}
          </Button>
        </div>
      </form>

      {result && (
        <div className="rounded-[10px] border border-success bg-success-soft p-3.5">
          <p className="mb-2.5 text-[13px] font-extrabold uppercase tracking-[0.08em] text-success-dark">
            Organização criada
          </p>
          <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-4 gap-y-2">
            <div className="flex flex-col gap-0.5">
              <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                ID
              </dt>
              <dd className="m-0 text-[13.5px] font-semibold text-ink">
                <MonoId value={result.id} maxWidth={220} />
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                Tipo
              </dt>
              <dd className="m-0 text-[13.5px] font-semibold text-ink">{result.type}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                Nome
              </dt>
              <dd className="m-0 text-[13.5px] font-semibold text-ink">{result.name}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                Status
              </dt>
              <dd className="m-0 text-[13.5px] font-semibold text-ink">{result.status}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-muted">
                Membership OWNER
              </dt>
              <dd className="m-0 text-[13.5px] font-semibold text-ink">
                {result.ownerMembershipId ? (
                  <MonoId value={result.ownerMembershipId} maxWidth={220} />
                ) : (
                  <span className="text-ink-muted">·</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Card>
  )
}
