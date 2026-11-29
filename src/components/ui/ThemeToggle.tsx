/**
 * ThemeToggle.tsx — alterna tema claro/escuro (persistido em localStorage).
 * Ícone do Google Material Symbols.
 */
import { useState } from 'react'
import { getTheme, toggleTheme } from '../../lib/theme'
import { Icon } from './Icon'

export function ThemeToggle() {
  const [dark, setDark] = useState(getTheme() === 'dark')

  return (
    <button
      type="button"
      onClick={() => {
        toggleTheme()
        setDark(getTheme() === 'dark')
      }}
      aria-label={dark ? 'Usar tema claro' : 'Usar tema escuro'}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-bold text-ink-muted transition hover:border-line-strong hover:text-ink"
    >
      <Icon name={dark ? 'light_mode' : 'dark_mode'} className="text-[18px]" />
      <span className="hidden sm:inline">{dark ? 'Claro' : 'Escuro'}</span>
    </button>
  )
}
