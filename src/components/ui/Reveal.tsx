/**
 * Reveal.tsx — wrapper de entrada com fade/slide (Motion).
 * `delay` permite o efeito em cascata em grids de cards.
 *
 * Entrada por viewport (`whileInView`) com `once: true`, não por montagem:
 *
 * - Com `initial` + `animate`, a animação roda a cada MOUNT. Como o app roda em
 *   `<StrictMode>` (dev), cada página que monta é desmontada e remontada uma vez
 *   — a animação dispara de novo ("mostra tudo, depois anima" / "parece rodar
 *   duas vezes"). `whileInView` com `once: true` mantém o estado "já animado"
 *   entre o reconecta do StrictMode, então roda exatamente uma vez.
 *
 * - Conteúdo acima da dobra entra animado na montagem (está no viewport);
 *   conteúdo abaixo da dobra revela ao rolar. Sem re-animação ao sair/voltar.
 */
import { motion } from 'motion/react'
import { type ReactNode } from 'react'

export function Reveal({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode
  delay?: number
  className?: string
}) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.5, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  )
}
