/**
 * equipment-sheet.ts — planilha de cadastro de equipamentos (onboarding, lote).
 *
 * Gera o modelo .xlsx, lê a planilha preenchida e valida as linhas. O exceljs entra só
 * por `import('exceljs')`, então não pesa no bundle inicial. Validação e conversão são
 * puras e seguem as mesmas regras do servidor (POST /api/equipment/batch).
 */
import type { CellValue, Row, Worksheet } from 'exceljs'

export const EQUIPMENT_TYPES = ['Trator', 'Colheitadeira', 'Pulverizador', 'Plantadeira', 'Caminhão', 'Outro'] as const
export const MAX_EQUIPMENT_ROWS = 200

/** Rascunho editável: tudo string (campos de formulário). year/hours podem ser '' */
export interface EquipmentDraft {
  name: string
  type: string
  make: string
  model: string
  serialNumber: string
  year: string
  hours: string
}

export type EquipmentField = keyof EquipmentDraft
export type EquipmentDraftErrors = Partial<Record<EquipmentField, string>>

export const EMPTY_EQUIPMENT_DRAFT: EquipmentDraft = {
  name: '',
  type: 'Trator',
  make: '',
  model: '',
  serialNumber: '',
  year: '',
  hours: '',
}

/** Item do corpo de POST /api/equipment/batch. Campos opcionais omitidos quando vazios. */
export interface EquipmentBatchItem {
  name: string
  type: string
  make: string
  model: string
  serialNumber: string
  fabricationYear?: number
  totalOperatingHours?: number
}

const SHEET_NAME = 'Equipamentos'
const INSTRUCTIONS_SHEET_NAME = 'Instruções'
const TEMPLATE_FILENAME = 'modelo-equipamentos-sompo.xlsx'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const UNREADABLE_ERROR = 'Não foi possível ler o arquivo. Use o modelo .xlsx.'
const MIN_YEAR = 1950
const MAX_YEAR = 2100
const YEAR_PATTERN = /^\d{4}$/
const DECIMAL_PATTERN = /^-?(\d+(\.\d*)?|\.\d+)$/

interface ColumnSpec {
  key: EquipmentField
  header: string
  width: number
  required: boolean
  description: string
}

const COLUMNS: ColumnSpec[] = [
  { key: 'name', header: 'Nome', width: 34, required: true, description: 'Nome que identifica o equipamento na fazenda.' },
  {
    key: 'type',
    header: 'Tipo',
    width: 18,
    required: true,
    description: `Escolha na lista: ${EQUIPMENT_TYPES.join(', ')}.`,
  },
  { key: 'make', header: 'Marca', width: 20, required: true, description: 'Fabricante, ex.: John Deere.' },
  { key: 'model', header: 'Modelo', width: 18, required: true, description: 'Modelo do fabricante, ex.: 7230J.' },
  {
    key: 'serialNumber',
    header: 'Número de série',
    width: 22,
    required: true,
    description: 'Número de série do equipamento. Não pode se repetir na planilha.',
  },
  {
    key: 'year',
    header: 'Ano de fabricação',
    width: 20,
    required: false,
    description: `Ano de fabricação, entre ${MIN_YEAR} e ${MAX_YEAR}. Pode ficar em branco.`,
  },
  {
    key: 'hours',
    header: 'Horas de uso',
    width: 16,
    required: false,
    description: 'Horas de uso (horímetro). Número, com vírgula ou ponto decimal. Pode ficar em branco.',
  },
]

const FIELDS = COLUMNS.map((column) => column.key)

/** Sinônimos aceitos na leitura. Chaves já normalizadas (sem acento, minúsculas, sem pontuação). */
const HEADER_ALIASES: Record<EquipmentField, string[]> = {
  name: ['nome'],
  type: ['tipo'],
  make: ['marca'],
  model: ['modelo'],
  serialNumber: ['numero de serie', 'serie', 'n serie', 'n de serie'],
  year: ['ano de fabricacao', 'ano'],
  hours: ['horas de uso', 'horas', 'horimetro'],
}

const EXAMPLE_LINE = 'Exemplo: Trator Fazenda Norte 01 | Trator | John Deere | 7230J | JD7230J-0042 | 2021 | 1250'

type SheetParseResult = { drafts: EquipmentDraft[]; ignoredRows: number; error?: string }
type ExcelJSModule = typeof import('exceljs')

/** Minúsculas, sem acento e com espaços colapsados. */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Chave de cabeçalho: como `fold`, mas pontuação (ex.: "N°") vira espaço. */
function headerKey(value: string): string {
  return fold(value).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Aceita vírgula decimal ("1250,5") e devolve string com ponto. */
function normalizeDecimal(value: string): string {
  return value.trim().replace(',', '.')
}

function checkText(value: string, max: number, emptyMessage: string): string | undefined {
  const text = value.trim()
  if (!text) return emptyMessage
  if (text.length > max) return `Use no máximo ${max} caracteres.`
  return undefined
}

function checkYear(value: string): string | undefined {
  const text = value.trim()
  if (!text) return undefined
  const year = Number(text)
  if (!YEAR_PATTERN.test(text) || year < MIN_YEAR || year > MAX_YEAR) {
    return `Ano inválido. Use um ano entre ${MIN_YEAR} e ${MAX_YEAR}.`
  }
  return undefined
}

function checkHours(value: string): string | undefined {
  const text = normalizeDecimal(value)
  if (!text) return undefined
  if (!DECIMAL_PATTERN.test(text) || !Number.isFinite(Number(text))) {
    return 'Horas devem ser um número, ex.: 1250 ou 1250,5.'
  }
  if (Number(text) < 0) return 'Horas não podem ser negativas.'
  return undefined
}

/** Valida um rascunho. Retorna {} quando válido. */
export function validateDraft(draft: EquipmentDraft): EquipmentDraftErrors {
  const type = draft.type.trim()
  const checks: Array<[EquipmentField, string | undefined]> = [
    ['name', checkText(draft.name, 255, 'Informe o nome do equipamento.')],
    [
      'type',
      !type ? 'Escolha o tipo do equipamento.' : (EQUIPMENT_TYPES as readonly string[]).includes(type) ? undefined : 'Escolha um tipo da lista.',
    ],
    ['make', checkText(draft.make, 100, 'Informe a marca.')],
    ['model', checkText(draft.model, 100, 'Informe o modelo.')],
    ['serialNumber', checkText(draft.serialNumber, 255, 'Informe o número de série.')],
    ['year', checkYear(draft.year)],
    ['hours', checkHours(draft.hours)],
  ]

  const errors: EquipmentDraftErrors = {}
  for (const [field, message] of checks) {
    if (message) errors[field] = message
  }
  return errors
}

/** Índices de linhas cujo número de série se repete (ignora caixa, espaços e vazios). */
export function findDuplicateSerials(drafts: EquipmentDraft[]): Set<number> {
  const keys = drafts.map((draft) => draft.serialNumber.trim().toLowerCase())
  const counts = new Map<string, number>()
  for (const key of keys) {
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const duplicates = new Set<number>()
  keys.forEach((key, index) => {
    if (key && (counts.get(key) ?? 0) > 1) duplicates.add(index)
  })
  return duplicates
}

/** Converte um rascunho válido no formato do POST /api/equipment/batch. */
export function draftToBatchItem(draft: EquipmentDraft): EquipmentBatchItem {
  const item: EquipmentBatchItem = {
    name: draft.name.trim(),
    type: draft.type.trim(),
    make: draft.make.trim(),
    model: draft.model.trim(),
    serialNumber: draft.serialNumber.trim(),
  }

  const year = draft.year.trim()
  if (year) item.fabricationYear = Number(year)

  const hours = normalizeDecimal(draft.hours)
  if (hours) item.totalOperatingHours = Number(hours)

  return item
}

/** Gera o modelo .xlsx (aba Equipamentos + aba Instruções). */
export async function buildEquipmentTemplate(): Promise<Blob> {
  const ExcelJS = await loadExcelJS()
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Sompo Field Risk'

  const sheet = workbook.addWorksheet(SHEET_NAME)
  sheet.columns = COLUMNS.map((column) => ({ header: column.header, width: column.width }))
  sheet.getRow(1).font = { bold: true }
  sheet.views = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2', activeCell: 'A2' }]

  for (let row = 2; row <= MAX_EQUIPMENT_ROWS + 1; row++) {
    sheet.getCell(`B${row}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`"${EQUIPMENT_TYPES.join(',')}"`],
      showErrorMessage: true,
      errorTitle: 'Tipo inválido',
      error: 'Escolha um tipo da lista.',
    }
  }

  const guide = workbook.addWorksheet(INSTRUCTIONS_SHEET_NAME)
  guide.columns = [{ width: 24 }, { width: 14 }, { width: 90 }]
  guide.addRow(['Modelo de cadastro de equipamentos']).font = { bold: true, size: 14 }
  guide.addRow([])
  guide.addRow(['Como preencher']).font = { bold: true }
  guide.addRow(['1. Preencha a aba Equipamentos, uma linha por equipamento, a partir da linha 2.'])
  guide.addRow(['2. Não altere os nomes das colunas na linha 1.'])
  guide.addRow([`3. Limite: ${MAX_EQUIPMENT_ROWS} equipamentos por planilha.`])
  guide.addRow([])
  guide.addRow(['Coluna', 'Obrigatória', 'O que preencher']).font = { bold: true }
  for (const column of COLUMNS) {
    guide.addRow([column.header, column.required ? 'Sim' : 'Não', column.description])
  }
  guide.addRow([])
  guide.addRow(['Exemplo (referência, não é importado):']).font = { bold: true }
  guide.addRow([EXAMPLE_LINE])

  const buffer = await workbook.xlsx.writeBuffer()
  return new Blob([buffer], { type: XLSX_MIME })
}

/** Baixa o modelo no navegador como 'modelo-equipamentos-sompo.xlsx'. */
export async function downloadEquipmentTemplate(): Promise<void> {
  const blob = await buildEquipmentTemplate()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = TEMPLATE_FILENAME
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Lê a planilha preenchida. Nunca lança: erros voltam em `error`. */
export async function parseEquipmentSheet(file: File | ArrayBuffer): Promise<SheetParseResult> {
  try {
    const data = file instanceof ArrayBuffer ? file : await file.arrayBuffer()
    const ExcelJS = await loadExcelJS()
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(data)

    const sheet = workbook.getWorksheet(SHEET_NAME) ?? workbook.worksheets[0]
    if (!sheet) return failure(UNREADABLE_ERROR)
    return readRows(sheet)
  } catch {
    return failure(UNREADABLE_ERROR)
  }
}

function failure(error: string): SheetParseResult {
  return { drafts: [], ignoredRows: 0, error }
}

/** Carrega o exceljs sob demanda. Alguns empacotamentos (CJS/UMD) expõem a classe só em `default`. */
async function loadExcelJS(): Promise<ExcelJSModule> {
  const mod = await import('exceljs')
  const interop = mod as ExcelJSModule & { default?: ExcelJSModule }
  return interop.Workbook ? mod : (interop.default ?? mod)
}

function readRows(sheet: Worksheet): SheetParseResult {
  const columns = mapHeaders(sheet.getRow(1))
  const missing = COLUMNS.filter((column) => column.required && columns[column.key] === undefined).map(
    (column) => column.header,
  )
  if (missing.length > 0) {
    return failure(`A planilha não tem as colunas obrigatórias: ${missing.join(', ')}. Use o modelo .xlsx.`)
  }

  const drafts: EquipmentDraft[] = []
  let lastFilledRow = 1

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    if (!hasAnyText(row)) return

    lastFilledRow = rowNumber
    const cell = (field: EquipmentField): string => {
      const column = columns[field]
      return column === undefined ? '' : cellToText(row.getCell(column).value)
    }
    drafts.push({
      name: cell('name'),
      type: normalizeType(cell('type')),
      make: cell('make'),
      model: cell('model'),
      serialNumber: cell('serialNumber'),
      year: cell('year'),
      hours: cell('hours'),
    })
  })

  if (drafts.length > MAX_EQUIPMENT_ROWS) {
    return failure(`A planilha tem mais de ${MAX_EQUIPMENT_ROWS} equipamentos. Divida em arquivos menores.`)
  }

  // Linhas em branco entre o cabeçalho e a última linha preenchida.
  const ignoredRows = Math.max(0, lastFilledRow - 1 - drafts.length)
  return { drafts, ignoredRows }
}

/** Mapeia cada campo para o número da coluna, pelos cabeçalhos da linha 1 (primeiro match vence). */
function mapHeaders(headerRow: Row): Partial<Record<EquipmentField, number>> {
  const columns: Partial<Record<EquipmentField, number>> = {}
  headerRow.eachCell((cell, columnNumber) => {
    const key = headerKey(cellToText(cell.value))
    for (const field of FIELDS) {
      if (columns[field] === undefined && HEADER_ALIASES[field].includes(key)) {
        columns[field] = columnNumber
      }
    }
  })
  return columns
}

function hasAnyText(row: Row): boolean {
  let filled = false
  row.eachCell({ includeEmpty: false }, (cell) => {
    if (!filled && cellToText(cell.value)) filled = true
  })
  return filled
}

/** Texto de uma célula: número, texto, rich text, fórmula (resultado), data ou hyperlink. */
function cellToText(value: CellValue | null | undefined): string {
  if (value == null) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toLocaleDateString('pt-BR')
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim()
  if ('formula' in value || 'sharedFormula' in value) return cellToText(value.result)
  if ('text' in value) return typeof value.text === 'string' ? value.text.trim() : cellToText(value.text)
  return ''
}

/** Caminhão em minúsculo vira 'Caminhão'. Sem correspondência, mantém o texto original. */
function normalizeType(text: string): string {
  const key = fold(text)
  return EQUIPMENT_TYPES.find((type) => fold(type) === key) ?? text
}
