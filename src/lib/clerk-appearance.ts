/**
 * clerk-appearance.ts — tema do Clerk alinhado à marca Sompo.
 *
 * O Clerk renderiza modais e popover num portal dentro de <body>. Para que
 * acompanhem o tema claro/escuro da app, as variáveis de aparência referenciam
 * as vars de runtime do design system (--surface, --ink, --line-strong, ...) que
 * alternam com a classe `.dark` no <html> (src/index.css). `colorPrimary` é o
 * vermelho da marca (não muda com o tema).
 *
 * SDK: @clerk/react v6 (current). Nomes atuais: colorForeground (não colorText),
 * colorMutedForeground, colorInput / colorInputForeground. O objeto é passado ao
 * `ClerkProvider` (aplica a todos os componentes: modais, popover do UserButton)
 * e pode ser estendido por componente (ex.: UserButton) quando necessário.
 */

import type { ClerkAppearanceTheme } from '@clerk/shared/types'

export const sompoClerkAppearance: ClerkAppearanceTheme = {
  variables: {
    // Marca — Sompo DS v1.0 #D4032F · brand-site #DF082A · hover #B00327 · focus #F97066
    colorPrimary: '#d4032f',
    colorDanger: '#f04438',
    colorSuccess: '#039855',
    colorWarning: '#f79009',
    colorRing: '#f97066',
    colorModalBackdrop: 'rgba(16, 24, 40, 0.6)',

    // Superfícies/texto — referenciam vars de runtime (trocam com .dark)
    colorBackground: 'var(--surface)',
    colorForeground: 'var(--ink)',
    colorMutedForeground: 'var(--ink-muted)',
    colorInput: 'var(--surface-subtle)',
    colorInputForeground: 'var(--ink)',
    colorBorder: 'var(--line-strong)',
    colorShimmer: 'var(--brand-soft)',

    // Tipografia/raio Sompo
    fontFamily: '"Open Sans", ui-sans-serif, system-ui, sans-serif',
    fontFamilyButtons: '"Open Sans", ui-sans-serif, system-ui, sans-serif',
    fontSize: '0.875rem',
    borderRadius: '15px',
  },
  elements: {
    // Card do modal e do popover do perfil seguem o raio de card da marca.
    card: { borderRadius: '15px' },
    userButtonPopoverCard: { borderRadius: '15px', boxShadow: 'var(--shadow-card)' },
    // Botão primário do formulário em cápsula (pill), como o Button primary.
    formButtonPrimary: {
      borderRadius: '9999px',
      fontWeight: 700,
      textTransform: 'none',
      letterSpacing: '0.01em',
    },
    formButtonReset: { borderRadius: '9999px' },
  },
  options: {
    logoImageUrl: '/assets/sompo-mark.png',
    socialButtonsVariant: 'iconButton',
  },
}
