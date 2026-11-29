/**
 * format.ts — formatadores pt-BR para a UI (Sompo Field Risk).
 *
 * Cores de estado Sompo (escalas capturadas): verde/âmbar/vermelho com
 * contraste AA em claro e escuro. Os rótulos acentuados são responsabilidade
 * da UI; os enums do contrato permanecem em ASCII (BAIXO, CRITICO, ...).
 */

import type { Classification, Trend } from './api'

/** Paleta de cores de classificação (UI-only — nunca vira campo de contrato). */
const CLASSIFICATION_LABEL: Record<Classification, string> = {
  BAIXO: 'Baixo',
  MODERADO: 'Moderado',
  ALTO: 'Alto',
  CRITICO: 'Crítico',
}

/**
 * Cores de classificação da escala Sompo.
 * Referenciam as variáveis de tema (`--color-*-dark` clareia no modo escuro),
 * então o mesmo valor mantém contraste AA em claro e escuro.
 */
const CLASSIFICATION_COLOR: Record<Classification, string> = {
  BAIXO: 'var(--color-success-dark)', // verde
  MODERADO: 'var(--color-warning-dark)', // âmbar
  ALTO: 'var(--color-danger)', // vermelho
  CRITICO: 'var(--color-danger-dark)', // vermelho adaptado ao tema
}

const TREND_LABEL: Record<Trend, string> = {
  MELHORANDO: 'Melhorando',
  PIORANDO: 'Piorando',
  ESTAVEL: 'Estável',
  INSUFICIENTE: 'Insuficiente',
}

const TREND_ARROW: Record<Trend, string> = {
  // A série exibida ao produtor é de score de risco: cair é melhorar.
  MELHORANDO: '↓',
  PIORANDO: '↑',
  ESTAVEL: '→',
  INSUFICIENTE: '—',
}

/** Rótulo pt-BR acentuado da classificação (ex.: `ALTO` → "Alto"). */
export function classificationLabel(classification: Classification): string {
  return CLASSIFICATION_LABEL[classification]
}

/** Cor da classificação (verde/amarelo/laranja/vermelho). */
export function classificationColor(classification: Classification): string {
  return CLASSIFICATION_COLOR[classification]
}

/** Rótulo pt-BR da tendência (ex.: `PIORANDO` → "Piorando"). */
export function trendLabel(trend: Trend): string {
  return TREND_LABEL[trend]
}

/** Seta da tendência de risco (↓ Melhorando · ↑ Piorando · → Estável · — Insuficiente). */
export function trendArrow(trend: Trend): string {
  return TREND_ARROW[trend]
}

/** Formata data ISO/pt-BR como DD/MM/AAAA. */
export function formatDate(value: string | Date): string {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(toDate(value))
}

/** Formata data ISO/pt-BR como DD/MM/AAAA HH:mm. */
export function formatDateTime(value: string | Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(toDate(value))
}

function toDate(value: string | Date): Date {
  if (typeof value !== 'string') return value
  // Strings date-only "YYYY-MM-DD" (ex.: "2026-08-05") são interpretadas pelo JS
  // como meia-noite UTC; no fuso local (ex.: pt-BR, UTC-3) o Intl formata o dia
  // anterior (04/08/2026). Para datas de calendário, montamos a meia-noite LOCAL.
  // Timestamps completos (com hora/fuso) seguem com `new Date(value)`.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    return new Date(Number(y), Number(m) - 1, Number(d))
  }
  return new Date(value)
}

/** Formata um score 0–100 como inteiro (ex.: 62.4 → "62"). */
export function formatScore(score: number): string {
  return String(Math.round(score))
}

/**
 * Cor do score para gauge/indicador (UI-only). É uma escala visual, NUNCA a
 * classificação do contrato — o backend é quem decide `classification`.
 * Alinhada às faixas canônicas (server/src/motor/config.ts:33-38): BAIXO≤49,
 * MODERADO 50-69, ALTO 70-84, CRITICO≥85.
 */
export function scoreColor(score: number): string {
  if (score >= 85) return CLASSIFICATION_COLOR.CRITICO
  // ALTO usa danger-dark (#b42318) em vez de danger (#f04438) para manter
  // contraste AA quando o valor vira texto sobre fundo claro (~3.3:1 → ~7:1).
  // A semântica das faixas (70–84 = ALTO) permanece inalterada.
  if (score >= 70) return 'var(--color-danger-dark)'
  if (score >= 50) return CLASSIFICATION_COLOR.MODERADO
  return CLASSIFICATION_COLOR.BAIXO
}
