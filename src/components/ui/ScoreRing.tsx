/**
 * ScoreRing.tsx — anel de score (0–100) animado. O objeto hero do produto.
 *
 * UI-only: a cor vem de `scoreColor` (escala visual), NUNCA da classificação
 * do contrato. O backend é quem decide `classification` e o score.
 * Conta o número e desenha o anel com Motion.
 */
import { motion, useInView } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { formatScore, scoreColor } from '../../lib/format'

const R = 42
const CIRC = 2 * Math.PI * R

/**
 * Conta 0→target via rAF. Só inicia quando `start` é true, para não disparar na
 * montagem (e portanto não rodar duas vezes sob `<StrictMode>` em dev).
 */
function useCountUp(target: number, start: boolean, duration = 900) {
  const [val, setVal] = useState(0)
  useEffect(() => {
    if (!start) return
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setVal(Math.round(target * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration, start])
  return val
}

export function ScoreRing({
  score,
  size = 96,
  caption,
  className = '',
}: {
  score: number
  size?: number
  /** Rótulo curto sob o número (ex.: classificação acentuada). */
  caption?: string
  className?: string
}) {
  const clamped = Math.max(0, Math.min(100, score))
  const color = scoreColor(clamped)
  // Revela o anel e o contador só quando entra no viewport (uma vez). Evita
  // disparar o desenho na montagem — e evitar o "anima duas vezes" do StrictMode.
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const shown = useCountUp(clamped, inView)

  return (
    <div ref={ref} className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={R} fill="none" strokeWidth={9} className="stroke-line" />
        <motion.circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke={color}
          strokeWidth={9}
          strokeLinecap="round"
          strokeDasharray={CIRC}
          initial={{ strokeDashoffset: CIRC }}
          animate={inView ? { strokeDashoffset: CIRC * (1 - clamped / 100) } : { strokeDashoffset: CIRC }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <motion.span
          initial={{ opacity: 0, y: 4 }}
          animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 4 }}
          transition={{ delay: 0.25 }}
          className="text-[26px] font-extrabold leading-none tracking-tight"
          style={{ color }}
        >
          {formatScore(shown)}
        </motion.span>
        {caption && (
          <span
            className="absolute -bottom-5 whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-ink-soft"
            style={{ width: size * 1.6, left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}
          >
            {caption}
          </span>
        )}
      </div>
    </div>
  )
}
