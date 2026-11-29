/** Monta conteúdo pesado somente quando sua área entra no viewport. */
import { useInView } from 'motion/react'
import { type ReactNode, useRef } from 'react'

export function LazyMount({
  children,
  fallback,
  className = '',
}: {
  children: ReactNode
  fallback: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.15 })

  return (
    <div ref={ref} className={className}>
      {inView ? children : fallback}
    </div>
  )
}
