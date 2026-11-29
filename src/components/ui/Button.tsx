/**
 * Button.tsx — botões do design system Sompo.
 * Primário: cápsula vermelha (assinatura da marca). Outline e ghost para ações secundárias.
 * Aceita `to` para renderizar um <Link> interno do react-router.
 */
import { type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-2 rounded-full font-bold whitespace-nowrap transition-all duration-200 select-none disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:shadow-none'

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-brand-site text-white shadow-sm hover:bg-brand-hover hover:-translate-y-0.5 hover:shadow-lg hover:shadow-brand-site/20',
  outline:
    'border border-line-strong bg-transparent text-ink hover:border-ink hover:bg-surface-subtle',
  ghost: 'text-ink-muted hover:text-ink hover:bg-surface-subtle',
  danger: 'bg-danger text-white shadow-sm hover:opacity-90 hover:-translate-y-0.5',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-4 text-[13.5px]',
  md: 'min-h-11 px-6 text-[15px]',
  lg: 'min-h-12 px-7 text-base',
}

interface BaseProps {
  variant?: ButtonVariant
  size?: ButtonSize
  children: ReactNode
  className?: string
}

type ButtonProps = BaseProps & ButtonHTMLAttributes<HTMLButtonElement> & { to?: undefined }
type LinkProps = BaseProps & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

export function Button(props: ButtonProps | LinkProps) {
  const { variant = 'primary', size = 'md', className = '', children, ...rest } = props
  const cls = `${base} ${variants[variant]} ${sizes[size]} ${className}`

  if ('to' in props && props.to !== undefined) {
    return (
      <Link to={props.to} className={cls} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}>
        {children}
      </Link>
    )
  }
  return (
    <button className={cls} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}>
      {children}
    </button>
  )
}
