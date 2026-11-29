import { ClerkProvider } from '@clerk/react'
import { MotionConfig } from 'motion/react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import { sompoClerkAppearance } from './lib/clerk-appearance'
import { initTheme } from './lib/theme'
import App from './App.tsx'

// Tema antes do primeiro render, para nao piscar (dark default p/ operador de campo).
initTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ClerkProvider
      publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/"
      appearance={sompoClerkAppearance}
    >
      <BrowserRouter>
        {/* `reducedMotion="user"` faz TODAS as animações Motion (Reveal, ScoreRing,
            SealMark) respeitarem prefers-reduced-motion — além do CSS já tratado.
            O padrão de entrada (whileInView + once, sem AnimatePresence de rota)
            evita o double-trigger do StrictMode e o blink de troca de página. */}
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </BrowserRouter>
    </ClerkProvider>
  </StrictMode>,
)
