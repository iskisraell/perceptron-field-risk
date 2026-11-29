/**
 * SealMark.tsx — o Selo Sompo (joia do produto): círculo com check.
 * Usado no dossiê, nos estados de aprovação e no perfil do equipamento.
 * `active` anima um pulso verde sutil.
 */
import { motion } from 'motion/react'

export function SealMark({
  active = true,
  size = 74,
  className = '',
}: {
  active?: boolean
  size?: number
  className?: string
}) {
  const stroke = active ? 'stroke-success' : 'stroke-line-strong'
  const check = active ? 'stroke-success' : 'stroke-ink-soft'

  return (
    <motion.div
      className={`relative shrink-0 ${className}`}
      style={{ width: size, height: size }}
      animate={
        active
          ? { boxShadow: ['0 0 0 0 rgba(3,152,85,0.28)', '0 0 0 9px rgba(3,152,85,0)'] }
          : undefined
      }
      transition={{ duration: 3.2, repeat: Infinity, ease: 'easeOut' }}
      aria-label={active ? 'Selo Sompo ativo' : 'Selo Sompo inativo'}
    >
      <svg viewBox="0 0 74 74" className="h-full w-full">
        <circle cx="37" cy="37" r="33" fill="none" strokeWidth={3} className={stroke} />
        <path
          d="M24 38l9 9 17-19"
          fill="none"
          strokeWidth={6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={check}
        />
      </svg>
    </motion.div>
  )
}
