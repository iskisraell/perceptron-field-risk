/**
 * public-theme.ts — tema das rotas públicas do Dossiê (fora do Clerk/AppShell).
 *
 * O app persiste a preferência de tema em `localStorage['sompo-theme']` (theme.ts).
 * Páginas públicas como o Dossiê via QR NÃO devem herdar a preferência salva de um
 * operador: aqui a aparência segue estritamente `prefers-color-scheme` do sistema.
 * `theme.ts` permanece intocado.
 */

type PublicTheme = 'light' | 'dark'

function apply(theme: PublicTheme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.dataset.theme = theme
}

/**
 * Aplica o tema público seguindo `prefers-color-scheme` (ignora o valor salvo
 * `sompo-theme`) e devolve um cleanup que remove o listener de mudança do sistema.
 * Chame num `useEffect` no topo do componente da rota pública.
 */
export function applyPublicTheme(): () => void {
  const mql = window.matchMedia('(prefers-color-scheme: dark)')
  const sync = () => apply(mql.matches ? 'dark' : 'light')
  sync()
  mql.addEventListener('change', sync)
  return () => mql.removeEventListener('change', sync)
}