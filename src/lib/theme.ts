/**
 * theme.ts — tema claro/escuro do Sompo Field Risk.
 *
 * Padrao: claro (fiel ao portal Sompo). Escuro e adaptacao de produto para
 * operadores no campo. A escolha e persistida em localStorage e o default
 * segue `prefers-color-scheme`. A classe `.dark` no <html> ativa o modo escuro.
 */

const THEME_KEY = 'sompo-theme'

export type Theme = 'light' | 'dark'

function readStored(): Theme | null {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* localStorage indisponivel (ex.: file:// em alguns browsers) */
  }
  return null
}

function apply(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.dataset.theme = theme
}

/** Chama antes do render para nao piscar o tema errado. */
export function initTheme(): Theme {
  const stored = readStored()
  const prefers: Theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const theme = stored ?? prefers
  apply(theme)
  return theme
}

export function getTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export function setTheme(theme: Theme) {
  apply(theme)
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    /* ignore */
  }
}

export function toggleTheme(): Theme {
  const next = getTheme() === 'dark' ? 'light' : 'dark'
  setTheme(next)
  return next
}
