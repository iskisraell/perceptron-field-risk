/**
 * EquipmentStep.tsx — passo "equipamentos" do onboarding.
 *
 * Duas formas de cadastrar as máquinas de UMA fazenda, sem sair do passo:
 * - Um a um: formulário com "Salvar e adicionar outro" (loop até acabar);
 * - Planilha: baixa o modelo .xlsx, envia preenchido, confere numa tabela editável
 *   e cadastra tudo de uma vez (`POST /api/equipment/batch`, falha parcial por linha).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'

import { apiClient, isApiError, type Equipment } from '../../lib/api'
import { ONBOARDING, ONBOARDING_EQUIP as T } from '../../lib/copy'
import {
  EMPTY_EQUIPMENT_DRAFT,
  EQUIPMENT_TYPES,
  MAX_EQUIPMENT_ROWS,
  downloadEquipmentTemplate,
  draftToBatchItem,
  findDuplicateSerials,
  parseEquipmentSheet,
  validateDraft,
  type EquipmentDraft,
  type EquipmentField,
} from '../../lib/equipment-sheet'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { FieldLabel, Input, Select } from '../ui/Input'
import { RegisteredEquipmentList } from './RegisteredEquipmentList'

interface Props {
  farm: { id: string; name: string }
  /** Quantos equipamentos novos foram cadastrados agora (alimenta o resumo final). */
  onCreated: (count: number) => void
  onContinue: () => void
  onSkip: () => void
}

type Mode = 'single' | 'sheet'

interface SheetRow {
  key: number
  draft: EquipmentDraft
  /** Erro devolvido pelo servidor (série já existente etc.); some ao editar a linha. */
  serverError?: string
}

const COLUMNS: Array<{ field: EquipmentField; label: string; width: string }> = [
  { field: 'name', label: 'Nome', width: 'min-w-[190px]' },
  { field: 'type', label: 'Tipo', width: 'min-w-[150px]' },
  { field: 'make', label: 'Marca', width: 'min-w-[130px]' },
  { field: 'model', label: 'Modelo', width: 'min-w-[150px]' },
  { field: 'serialNumber', label: 'Nº de série', width: 'min-w-[160px]' },
  { field: 'year', label: 'Ano', width: 'min-w-[80px]' },
  { field: 'hours', label: 'Horas', width: 'min-w-[90px]' },
]

/** Célula da tabela: controle nativo compacto (o Select do DS é alto demais e abre popup fora do scroll). */
const CELL_CLS =
  'w-full min-h-9 rounded-[8px] border bg-surface px-2 text-[13.5px] text-ink transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft'

function ModeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-10 rounded-full px-5 text-[14px] font-bold transition-colors ${
        active ? 'bg-brand-site text-white shadow-sm' : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
      }`}
    >
      {children}
    </button>
  )
}

export function EquipmentStep({ farm, onCreated, onContinue, onSkip }: Props) {
  const [mode, setMode] = useState<Mode>('single')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // -- Cadastrados (fonte de verdade é o servidor; recarrega a cada gravação) ----
  const [saved, setSaved] = useState<Equipment[]>([])
  const [loadingSaved, setLoadingSaved] = useState(true)
  const registered = saved.length

  const loadSaved = useCallback(async (): Promise<Equipment[] | null> => {
    try {
      const all: Equipment[] = []
      for (let page = 1; page <= 5; page += 1) {
        const out = await apiClient.equipment.list({ farmId: farm.id, page, pageSize: 100 })
        all.push(...out.data)
        if (!out.hasMore) break
      }
      setSaved(all)
      return all
    } catch {
      // A lista é apoio: falhar aqui não pode travar o cadastro.
      return null
    } finally {
      setLoadingSaved(false)
    }
  }, [farm.id])

  useEffect(() => {
    void loadSaved()
  }, [loadSaved])

  // -- Um a um ---------------------------------------------------------------
  const [form, setForm] = useState<EquipmentDraft>(EMPTY_EQUIPMENT_DRAFT)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<Equipment | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  function startEdit(item: Equipment) {
    setMode('single')
    setEditing(item)
    setError(null)
    setNotice(null)
    setForm({
      name: item.name,
      type: item.type ?? EMPTY_EQUIPMENT_DRAFT.type,
      make: item.make,
      model: item.model,
      serialNumber: item.serialNumber,
      year: item.fabricationYear != null ? String(item.fabricationYear) : '',
      hours: item.totalOperatingHours != null ? String(item.totalOperatingHours) : '',
    })
    window.setTimeout(() => nameRef.current?.focus(), 0)
  }

  function cancelEdit() {
    setEditing(null)
    setError(null)
    setForm(EMPTY_EQUIPMENT_DRAFT)
  }

  async function saveEdit() {
    if (!editing) return
    const errors = validateDraft(form)
    if (Object.keys(errors).length > 0) {
      setNotice(null)
      setError(errors.year ?? errors.hours ?? T.preenchaObrigatorios)
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const item = draftToBatchItem(form)
      await apiClient.equipment.update(editing.id, { ...item, totalOperatingHours: item.totalOperatingHours ?? null })
      setNotice(T.atualizadoOk(form.name.trim()))
      setEditing(null)
      setForm(EMPTY_EQUIPMENT_DRAFT)
      await loadSaved()
    } catch (err) {
      setError(isApiError(err) ? err.message : ONBOARDING.erroGenerico)
      // Se o ativo travou (entrou em vistoria em outra aba/sessão), a lista mostra o estado real e a edição sai.
      const fresh = await loadSaved()
      const current = fresh?.find((item) => item.id === editing.id)
      if (current && current.status !== 'NEEDS_INITIAL_INSPECTION') {
        setEditing(null)
        setForm(EMPTY_EQUIPMENT_DRAFT)
      }
    } finally {
      setSaving(false)
    }
  }

  async function saveOne(afterSave: 'again' | 'continue') {
    const errors = validateDraft(form)
    if (Object.keys(errors).length > 0) {
      setNotice(null)
      setError(errors.year ?? errors.hours ?? T.preenchaObrigatorios)
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      await apiClient.equipment.create({ ...draftToBatchItem(form), currentFarmId: farm.id })
      onCreated(1)
      if (afterSave === 'continue') {
        onContinue()
        return
      }
      void loadSaved()
      setNotice(T.salvoOk(form.name.trim()))
      // Mantém tipo/marca/modelo (frotas costumam repetir); limpa o que identifica a máquina.
      setForm((current) => ({ ...current, name: '', serialNumber: '', year: '', hours: '' }))
      nameRef.current?.focus()
    } catch (err) {
      setError(isApiError(err) ? err.message : ONBOARDING.erroGenerico)
    } finally {
      setSaving(false)
    }
  }

  function onSubmitSingle(event: FormEvent) {
    event.preventDefault()
    if (editing) void saveEdit()
    else void saveOne('again')
  }

  const setField = (field: EquipmentField, value: string) => setForm((current) => ({ ...current, [field]: value }))

  // -- Planilha --------------------------------------------------------------
  const [rows, setRows] = useState<SheetRow[]>([])
  const [ignored, setIgnored] = useState(0)
  const [reading, setReading] = useState(false)
  const [sending, setSending] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)
  const nextKey = useRef(1)
  const fileRef = useRef<HTMLInputElement>(null)

  const duplicateIdx = useMemo(() => findDuplicateSerials(rows.map((row) => row.draft)), [rows])
  const rowErrors = useMemo(
    () =>
      rows.map((row, index) => {
        const errors = validateDraft(row.draft)
        if (duplicateIdx.has(index)) errors.serialNumber = errors.serialNumber ?? 'Série repetida na tabela'
        return errors
      }),
    [rows, duplicateIdx],
  )
  const invalidCount = rows.filter((row, index) => Object.keys(rowErrors[index] ?? {}).length > 0 || row.serverError).length
  const validRows = rows.filter((row, index) => Object.keys(rowErrors[index] ?? {}).length === 0 && !row.serverError)

  async function onFile(file: File | undefined) {
    if (!file) return
    setReading(true)
    setError(null)
    setNotice(null)
    const result = await parseEquipmentSheet(file)
    setReading(false)
    if (fileRef.current) fileRef.current.value = ''
    if (result.error) {
      setError(result.error)
      return
    }
    setFileName(file.name)
    setIgnored(result.ignoredRows)
    setRows(result.drafts.map((draft) => ({ key: nextKey.current++, draft })))
  }

  function updateRow(key: number, field: EquipmentField, value: string) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { key, draft: { ...row.draft, [field]: value }, serverError: undefined } : row)),
    )
  }

  function addRow() {
    if (rows.length >= MAX_EQUIPMENT_ROWS) {
      setError(T.limiteLinhas)
      return
    }
    setRows((current) => [...current, { key: nextKey.current++, draft: { ...EMPTY_EQUIPMENT_DRAFT } }])
  }

  async function sendBatch() {
    if (validRows.length === 0) return
    setSending(true)
    setError(null)
    setNotice(null)
    try {
      const sentKeys = validRows.map((row) => row.key)
      const out = await apiClient.equipment.createBatch({
        farmId: farm.id,
        items: validRows.map((row) => draftToBatchItem(row.draft)),
      })
      const failures = new Map<number, string>()
      for (const result of out.results) {
        if (result.status === 'FAILED') failures.set(sentKeys[result.index], result.message)
      }
      setRows((current) =>
        current
          .filter((row) => !sentKeys.includes(row.key) || failures.has(row.key))
          .map((row) => (failures.has(row.key) ? { ...row, serverError: failures.get(row.key) } : row)),
      )
      if (out.created > 0) {
        onCreated(out.created)
        void loadSaved()
      }
      setNotice(out.failed === 0 ? T.resultadoTotal(out.created) : T.resultadoParcial(out.created, out.failed))
    } catch (err) {
      setError(isApiError(err) ? err.message : T.erroEnvio)
    } finally {
      setSending(false)
    }
  }

  const alerts = (
    <>
      {error && (
        <p role="alert" className="m-0 mt-4 text-[13.5px] font-semibold leading-relaxed text-danger-dark">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 mt-4 flex items-center gap-2 text-[13.5px] font-semibold leading-relaxed text-success-dark">
          <Icon name="check_circle" className="text-[18px]" />
          {notice}
        </p>
      )}
    </>
  )

  return (
    <div className={`mx-auto ${mode === 'sheet' ? 'max-w-[960px]' : 'max-w-[720px]'}`}>
      <h1 className="m-0 text-[clamp(26px,4.4vw,38px)] font-extrabold leading-tight tracking-[-0.02em] text-ink">
        {T.titulo(farm.name)}
      </h1>
      <p className="m-0 mt-3 max-w-[640px] text-[15px] leading-[1.6] text-ink-muted">{T.lead}</p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Forma de cadastro" className="inline-flex gap-1 rounded-full border border-line bg-surface p-1">
          <ModeButton active={mode === 'single'} onClick={() => { setMode('single'); setError(null) }}>
            {T.modoUmAUm}
          </ModeButton>
          <ModeButton
            active={mode === 'sheet'}
            onClick={() => {
              if (editing) cancelEdit()
              setMode('sheet')
              setError(null)
            }}
          >
            {T.modoPlanilha}
          </ModeButton>
        </div>
        {registered > 0 && (
          <Chip tone="green">
            <Icon name="check_circle" className="text-[15px]" />
            {T.cadastrados(registered)}
          </Chip>
        )}
      </div>

      {mode === 'single' && (
        <form onSubmit={onSubmitSingle} noValidate>
          <Card className={`mt-4 p-4 sm:p-5 ${editing ? 'border-brand-site ring-4 ring-brand-soft' : ''}`}>
            {editing && (
              <p className="m-0 mb-4 flex items-center gap-2 text-[13.5px] font-bold text-brand">
                <Icon name="edit" className="text-[18px]" />
                {T.editando(editing.name)}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldLabel label={ONBOARDING.nomeEquipamento}>
                <Input
                  ref={nameRef}
                  value={form.name}
                  placeholder={ONBOARDING.nomeEquipamentoPlaceholder}
                  onChange={(event) => setField('name', event.target.value)}
                />
              </FieldLabel>
              <FieldLabel label={ONBOARDING.tipoEquipamento}>
                <Select value={form.type} onChange={(event) => setField('type', event.target.value)}>
                  {!(EQUIPMENT_TYPES as readonly string[]).includes(form.type) && (
                    <option value={form.type}>{form.type}</option>
                  )}
                  {EQUIPMENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </Select>
              </FieldLabel>
              <FieldLabel label={ONBOARDING.marca}>
                <Input value={form.make} placeholder={ONBOARDING.marcaPlaceholder} onChange={(event) => setField('make', event.target.value)} />
              </FieldLabel>
              <FieldLabel label={ONBOARDING.modelo}>
                <Input value={form.model} placeholder={ONBOARDING.modeloPlaceholder} onChange={(event) => setField('model', event.target.value)} />
              </FieldLabel>
              <div className="sm:col-span-2">
                <FieldLabel label={ONBOARDING.serie}>
                  <Input
                    value={form.serialNumber}
                    placeholder={ONBOARDING.seriePlaceholder}
                    onChange={(event) => setField('serialNumber', event.target.value)}
                  />
                </FieldLabel>
              </div>
              <FieldLabel label={ONBOARDING.ano}>
                <Input
                  value={form.year}
                  inputMode="numeric"
                  placeholder="2021"
                  onChange={(event) => setField('year', event.target.value.replace(/\D/g, '').slice(0, 4))}
                />
              </FieldLabel>
              <FieldLabel label={ONBOARDING.horas}>
                <Input value={form.hours} inputMode="decimal" placeholder="1250" onChange={(event) => setField('hours', event.target.value)} />
              </FieldLabel>
            </div>
          </Card>

          {alerts}

          {editing ? (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" type="submit" disabled={saving}>
                <Icon name="check" className="text-[18px]" />
                {saving ? T.salvando : T.salvarAlteracoes}
              </Button>
              <Button size="lg" variant="outline" type="button" disabled={saving} onClick={cancelEdit}>
                {T.cancelarEdicao}
              </Button>
            </div>
          ) : (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Button size="lg" type="submit" disabled={saving}>
                <Icon name="add" className="text-[18px]" />
                {saving ? T.salvando : T.salvarEAdicionar}
              </Button>
              <Button size="lg" variant="outline" type="button" disabled={saving} onClick={() => void saveOne('continue')}>
                {T.salvarEConcluir}
              </Button>
              {registered > 0 ? (
                <Button variant="ghost" type="button" disabled={saving} onClick={onContinue}>
                  {T.continuar}
                </Button>
              ) : (
                <Button variant="ghost" type="button" disabled={saving} onClick={onSkip}>
                  {T.cadastrarDepois}
                </Button>
              )}
            </div>
          )}
        </form>
      )}

      {mode === 'sheet' && (
        <div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Card className="flex flex-col gap-3 p-4 sm:p-5">
              <h2 className="m-0 text-[15.5px] font-extrabold text-ink">{T.planilhaTitulo}</h2>
              <p className="m-0 text-[13.5px] leading-[1.6] text-ink-muted">{T.planilhaLead}</p>
              <div>
                <Button variant="outline" onClick={() => void downloadEquipmentTemplate()}>
                  <Icon name="download" className="text-[18px]" />
                  {T.baixarModelo}
                </Button>
              </div>
            </Card>
            <Card className="flex flex-col gap-3 p-4 sm:p-5">
              <h2 className="m-0 text-[15.5px] font-extrabold text-ink">{T.enviarTitulo}</h2>
              <p className="m-0 text-[13.5px] leading-[1.6] text-ink-muted">
                {fileName ? fileName : 'Arquivo .xlsx baseado no modelo.'}
              </p>
              <div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  id="equipment-sheet-file"
                  data-testid="equipment-sheet-file"
                  onChange={(event) => void onFile(event.target.files?.[0])}
                />
                <Button variant={rows.length > 0 ? 'outline' : 'primary'} disabled={reading || sending} onClick={() => fileRef.current?.click()}>
                  <Icon name="upload_file" className="text-[18px]" />
                  {reading ? T.lendo : rows.length > 0 ? T.trocarArquivo : T.escolherArquivo}
                </Button>
              </div>
            </Card>
          </div>

          {alerts}

          {rows.length > 0 && (
            <section className="mt-6" aria-label={T.revisaoTitulo}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="m-0 text-[15.5px] font-extrabold text-ink">{T.revisaoTitulo}</h2>
                  <p className="m-0 mt-1 text-[13.5px] text-ink-muted">{T.revisaoLead}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone="green">{T.prontos(validRows.length)}</Chip>
                  {invalidCount > 0 && <Chip tone="red">{T.comErro(invalidCount)}</Chip>}
                  {ignored > 0 && <Chip>{T.linhasIgnoradas(ignored)}</Chip>}
                </div>
              </div>

              <Card className="mt-3 overflow-x-auto p-0">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-surface-subtle text-[12px] font-bold uppercase tracking-[0.06em] text-ink-soft">
                      <th className="w-10 px-2 py-2.5 text-center">#</th>
                      {COLUMNS.map((column) => (
                        <th key={column.field} className={`px-2 py-2.5 ${column.width}`}>
                          {column.label}
                        </th>
                      ))}
                      <th className="w-10 px-2 py-2.5">
                        <span className="sr-only">{T.removerLinha}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.flatMap((row, index) => {
                      const errors = rowErrors[index] ?? {}
                      const messages = [...new Set([...Object.values(errors), ...(row.serverError ? [row.serverError] : [])])]
                      const bad = messages.length > 0
                      const dataRow = (
                        <tr key={row.key} className={`align-top ${bad ? 'bg-danger-soft/40' : 'border-b border-line last:border-b-0'}`}>
                          <td className="px-2 py-2 text-center text-[12.5px] font-bold text-ink-soft">{index + 1}</td>
                          {COLUMNS.map((column) => {
                            const invalid = Boolean(errors[column.field]) || (column.field === 'serialNumber' && Boolean(row.serverError))
                            const common = {
                              'aria-label': `${column.label}, linha ${index + 1}`,
                              'aria-invalid': invalid || undefined,
                              className: `${CELL_CLS} ${invalid ? 'border-danger' : 'border-line-strong'}`,
                            }
                            return (
                              <td key={column.field} className="px-2 py-2">
                                {column.field === 'type' ? (
                                  <select {...common} value={row.draft.type} onChange={(event) => updateRow(row.key, 'type', event.target.value)}>
                                    {!(EQUIPMENT_TYPES as readonly string[]).includes(row.draft.type) && (
                                      <option value={row.draft.type}>{row.draft.type || 'Selecione'}</option>
                                    )}
                                    {EQUIPMENT_TYPES.map((type) => (
                                      <option key={type} value={type}>
                                        {type}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    {...common}
                                    value={row.draft[column.field]}
                                    inputMode={column.field === 'year' ? 'numeric' : column.field === 'hours' ? 'decimal' : undefined}
                                    onChange={(event) => updateRow(row.key, column.field, event.target.value)}
                                  />
                                )}
                              </td>
                            )
                          })}
                          <td className="px-2 py-2">
                            <button
                              type="button"
                              aria-label={`${T.removerLinha} ${index + 1}`}
                              className="grid size-9 place-items-center rounded-full text-ink-soft transition-colors hover:bg-surface-subtle hover:text-danger"
                              onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                            >
                              <Icon name="delete" className="text-[18px]" />
                            </button>
                          </td>
                        </tr>
                      )
                      if (!bad) return [dataRow]
                      return [
                        dataRow,
                        <tr key={`${row.key}-msg`} className="border-b border-line bg-danger-soft/40 last:border-b-0">
                          <td />
                          <td colSpan={COLUMNS.length + 1} className="px-2 pb-2 text-[12.5px] font-semibold text-danger-dark">
                            {messages.join(' · ')}
                          </td>
                        </tr>,
                      ]
                    })}
                  </tbody>
                </table>
              </Card>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button size="lg" disabled={sending || validRows.length === 0} onClick={() => void sendBatch()}>
                  {sending ? T.cadastrandoN : T.cadastrarN(validRows.length)}
                  <Icon name="arrow_forward" className="text-[18px]" />
                </Button>
                <Button variant="outline" disabled={sending || rows.length >= MAX_EQUIPMENT_ROWS} onClick={addRow}>
                  <Icon name="add" className="text-[18px]" />
                  {T.adicionarLinha}
                </Button>
              </div>
            </section>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {registered > 0 ? (
              <Button size="lg" variant={rows.length === 0 ? 'primary' : 'outline'} disabled={sending} onClick={onContinue}>
                {T.continuar}
                <Icon name="arrow_forward" className="text-[18px]" />
              </Button>
            ) : (
              <Button variant="ghost" disabled={sending} onClick={onSkip}>
                {T.cadastrarDepois}
              </Button>
            )}
          </div>
        </div>
      )}

      <RegisteredEquipmentList items={saved} loading={loadingSaved} editingId={editing?.id ?? null} onEdit={startEdit} />
    </div>
  )
}
