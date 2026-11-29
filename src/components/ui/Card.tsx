/**
 * Card.tsx — superfície padrão do app (raio 15px, sombra suave).
 * `hover` ativa o lift sutil usado em cards clicáveis.
 */
import { type HTMLAttributes } from 'react'

export function Card({
  hover = false,
  className = '',
  ...rest
}: HTMLAttributes<HTMLDivElement> & { hover?: boolean }) {
  const cls = `rounded-[15px] border border-line bg-surface shadow-card ${
    hover ? 'transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-hover' : ''
  } ${className}`
  return <div className={cls} {...rest} />
}
