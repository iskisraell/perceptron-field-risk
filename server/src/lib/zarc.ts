/**
 * zarc.ts — leitura do calendário de plantio indicado (ZARC/MAPA), referência
 * estática real gerada a partir da Tábua de Risco oficial (safra 2026/2027),
 * escopada às fazendas demo (S8). Sem chamada externa: dado público baixado e
 * versionado no repo, não muda em tempo real como clima.
 *
 * Fonte: https://dados.agricultura.gov.br/dataset/tabua-de-risco-zoneamento-agricola-de-risco-climatico
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

interface ZarcEntry {
  cropName: string
  riskLevel: number
  windowStartDec: number
  windowEndDec: number
  windowLabel: string
  portaria: string
}

interface ZarcReference {
  source: string
  sourceUrl: string
  safra: string
  bySite: Record<string, Record<string, ZarcEntry>>
}

let cached: ZarcReference | null = null

function loadReference(): ZarcReference {
  if (!cached) {
    const file = path.join(__dirname, '../../db/fixtures/reference/zarc-planting-windows-2026-2027.json')
    cached = JSON.parse(readFileSync(file, 'utf-8')) as ZarcReference
  }
  return cached
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function decendioStart(dec: number, year: number): Date {
  const month = Math.floor((dec - 1) / 3)
  const part = (dec - 1) % 3
  const day = part === 0 ? 1 : part === 1 ? 11 : 21
  return new Date(Date.UTC(year, month, day))
}

function decendioEnd(dec: number, year: number): Date {
  const month = Math.floor((dec - 1) / 3)
  const part = (dec - 1) % 3
  const day = part === 2 ? MONTH_DAYS[month] : part === 0 ? 10 : 20
  return new Date(Date.UTC(year, month, day, 23, 59, 59))
}

export interface PlantingWindow {
  cropName: string
  riskLevel: number
  windowLabel: string
  portaria: string
  isCurrentlyInWindow: boolean
  /** Dias até o início da próxima janela (0 se já está dentro dela). */
  startsInDays: number
  /** Início/fim da próxima ocorrência da janela (ISO), pra cruzar com prazos de outros módulos (ex: validade de selo). */
  windowStart: string
  windowEnd: string
  /**
   * Decêndio inicial/final (1–36, ciclo anual fixo) do calendário ZARC. Nenhuma
   * janela do fixture cruza virada de ano (windowEndDec >= windowStartDec sempre),
   * então dá pra marcar "dentro da janela" em qualquer mês/ano só comparando o
   * decêndio do dia — sem precisar guardar mês/dia cíclico à parte.
   */
  windowStartDec: number
  windowEndDec: number
  source: string
  sourceUrl: string
  safra: string
}

/**
 * Janela de plantio indicada pra um município + cultura. Se a janela deste ano
 * já passou, projeta pro mesmo período no ano seguinte (o ZARC é um calendário
 * cíclico anual, não específico de uma safra futura única).
 */
export function getPlantingWindow(municipio: string, cropType: string, today = new Date()): PlantingWindow | null {
  const ref = loadReference()
  const entry = ref.bySite[municipio]?.[cropType]
  if (!entry) return null

  const year = today.getUTCFullYear()
  let start = decendioStart(entry.windowStartDec, year)
  let end = decendioEnd(entry.windowEndDec, year)
  if (end < today) {
    start = decendioStart(entry.windowStartDec, year + 1)
    end = decendioEnd(entry.windowEndDec, year + 1)
  }

  const isCurrentlyInWindow = today >= start && today <= end
  const startsInDays = isCurrentlyInWindow ? 0 : Math.ceil((start.getTime() - today.getTime()) / 86_400_000)

  return {
    cropName: entry.cropName,
    riskLevel: entry.riskLevel,
    windowLabel: entry.windowLabel,
    portaria: entry.portaria,
    isCurrentlyInWindow,
    startsInDays,
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    windowStartDec: entry.windowStartDec,
    windowEndDec: entry.windowEndDec,
    source: ref.source,
    sourceUrl: ref.sourceUrl,
    safra: ref.safra,
  }
}

/** Culturas com janela ZARC conhecida pro município (pra popular um seletor real, sem inventar opções). */
export function listCropsForMunicipio(municipio: string): string[] {
  const ref = loadReference()
  return Object.keys(ref.bySite[municipio] ?? {}).sort()
}
