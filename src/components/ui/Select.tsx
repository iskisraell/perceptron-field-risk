/**
 * Select.tsx — dropdown customizado do design system.
 *
 * Mantém a API de <select> para que formulários existentes continuem
 * recebendo ChangeEvent<HTMLSelectElement>, mas oferece uma superfície mais
 * consistente, busca em listas longas e navegação completa por teclado.
 */
import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ChangeEventHandler,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Icon } from './Icon'

const CONTROL_CLS: Record<'default' | 'subtle', string> = {
  default:
    'flex w-full min-h-11 items-center justify-between gap-3 rounded-[10px] border border-line-strong bg-surface px-3.5 text-left text-[15px] text-ink transition focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand-soft disabled:cursor-not-allowed disabled:opacity-50',
  // Filtro de lista, não campo de formulário: mais baixo, borda mais fina e sem
  // fundo sólido — não deve competir visualmente com os cards de conteúdo.
  subtle:
    'flex w-full min-h-8 items-center justify-between gap-2 rounded-full border border-line bg-transparent px-3 text-left text-[12.5px] font-semibold text-ink-muted transition hover:border-line-strong hover:bg-surface-subtle focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft disabled:cursor-not-allowed disabled:opacity-50',
}

type SelectProps = Omit<ComponentPropsWithoutRef<'select'>, 'children' | 'onChange'> & {
  children?: ReactNode
  onChange?: ChangeEventHandler<HTMLSelectElement>
  /** Força ou desativa a busca; por padrão, listas com mais de 5 opções são pesquisáveis. */
  searchable?: boolean
  searchPlaceholder?: string
  /** `subtle` — pill mais discreto para barras de filtro (default: campo de formulário). */
  tone?: 'default' | 'subtle'
  /** Peso da fonte das opções na lista aberta (default: negrito). `false` deixa
   * texto normal — melhor pra listas de valores simples (ex.: anos), onde
   * negrito em toda opção fica pesado. */
  boldOptions?: boolean
}

interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  group?: string
}

interface OptionNodeProps {
  children?: ReactNode
  value?: string | number
  disabled?: boolean
  label?: string
  labelText?: string
}

interface OptionGroupNodeProps {
  children?: ReactNode
  label?: string
  disabled?: boolean
}

function textFromNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textFromNode).join('')
  if (isValidElement(node)) {
    return textFromNode((node.props as { children?: ReactNode }).children)
  }
  return ''
}

function readOptions(children: ReactNode): SelectOption[] {
  const options: SelectOption[] = []

  function visit(nodes: ReactNode, group?: string, groupDisabled = false) {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) return

      if (child.type === Fragment) {
        visit((child.props as { children?: ReactNode }).children, group, groupDisabled)
        return
      }

      if (child.type === 'option') {
        const props = child.props as OptionNodeProps
        const label = props.labelText ?? props.label ?? textFromNode(props.children)
        options.push({
          value: String(props.value ?? ''),
          label: label || String(props.value ?? ''),
          disabled: groupDisabled || props.disabled,
          group,
        })
        return
      }

      if (child.type === 'optgroup') {
        const props = child.props as OptionGroupNodeProps
        visit(props.children, props.label, groupDisabled || Boolean(props.disabled))
      }
    })
  }

  visit(children)
  return options
}

export function Select({
  className = '',
  children,
  value,
  defaultValue,
  onChange,
  disabled = false,
  required,
  id,
  name,
  style,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  searchable,
  searchPlaceholder = 'Buscar opções',
  tone = 'default',
  boldOptions = true,
  ...nativeProps
}: SelectProps) {
  const options = useMemo(() => readOptions(children), [children])
  const shouldSearch = searchable ?? options.length > 5
  const selectValue = value === undefined ? undefined : String(value)
  const [internalValue, setInternalValue] = useState(String(defaultValue ?? ''))
  const selectedValue = selectValue ?? internalValue
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const nativeSelectRef = useRef<HTMLSelectElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listboxRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    if (!normalizedQuery) return options
    return options.filter((option) => option.label.toLocaleLowerCase().includes(normalizedQuery))
  }, [options, query])

  const selectedOption = options.find((option) => option.value === selectedValue)
  const activeOption = filteredOptions[activeIndex]

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!open) return

    const frame = window.requestAnimationFrame(() => {
      if (shouldSearch) searchRef.current?.focus()
      else listboxRef.current?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, shouldSearch])

  useEffect(() => {
    if (!open) return

    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, filteredOptions.length - 1)))
  }, [filteredOptions.length])

  function closeAndFocus() {
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus()
  }

  function openMenu() {
    const selectedIndex = options.findIndex((option) => option.value === selectedValue && !option.disabled)
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setQuery('')
    setOpen(true)
  }

  function emitChange(nextValue: string) {
    setInternalValue(nextValue)
    const target = nativeSelectRef.current
    if (!target) return

    target.value = nextValue
    if (onChange) {
      const event = { target, currentTarget: target } as unknown as ChangeEvent<HTMLSelectElement>
      onChange(event)
    }
  }

  function choose(option: SelectOption) {
    if (option.disabled) return
    emitChange(option.value)
    setQuery('')
    closeAndFocus()
  }

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        openMenu()
      } else {
        setActiveIndex((current) =>
          event.key === 'ArrowDown'
            ? Math.min(current + 1, Math.max(filteredOptions.length - 1, 0))
            : Math.max(current - 1, 0),
        )
      }
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) openMenu()
      else if (activeOption) choose(activeOption)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      closeAndFocus()
    }
  }

  function handleListKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => Math.min(current + 1, Math.max(filteredOptions.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(Math.max(filteredOptions.length - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (activeOption) choose(activeOption)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeAndFocus()
    }
  }

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (shouldSearch) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => Math.min(current + 1, Math.max(filteredOptions.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Enter' && activeOption) {
      event.preventDefault()
      choose(activeOption)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeAndFocus()
    }
  }

  const triggerLabel = selectedOption?.label ?? 'Selecionar opção'

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-required={required || undefined}
        className={CONTROL_CLS[tone]}
        style={style as CSSProperties | undefined}
        onClick={() => (open ? closeAndFocus() : openMenu())}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={`min-w-0 flex-1 truncate ${tone === 'subtle' ? (selectedOption ? 'text-ink' : 'text-ink-muted') : selectedOption ? 'text-ink' : 'text-ink-soft'}`}>
          {triggerLabel}
        </span>
        <Icon
          name="expand_more"
          aria-hidden="true"
          className={`shrink-0 transition-transform duration-200 ${tone === 'subtle' ? 'text-[15px] text-ink-soft/70' : 'text-[19px] text-ink-soft'} ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <select
        ref={nativeSelectRef}
        id={id ? `${id}-native` : undefined}
        name={name}
        value={selectedValue}
        disabled={disabled}
        required={required}
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
        onChange={() => undefined}
        {...nativeProps}
      >
        {children}
      </select>

      {open && (
        <div
          ref={listboxRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ?? 'Opções'}
          aria-activedescendant={!shouldSearch && activeOption ? `${listboxId}-option-${activeIndex}` : undefined}
          tabIndex={shouldSearch ? -1 : 0}
          onKeyDown={handleMenuKeyDown}
          className="absolute left-0 top-[calc(100%+6px)] z-[70] w-max min-w-full max-w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-[12px] border border-line bg-surface p-1.5 shadow-[0_18px_40px_rgba(16,24,40,0.18)]"
        >
          {shouldSearch && (
            <div className="border-b border-line px-1 pb-1.5">
              <div className="flex items-center gap-2 rounded-[9px] border border-line bg-surface-subtle px-2.5">
                <Icon name="search" aria-hidden="true" className="shrink-0 text-[16px] text-ink-soft" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setActiveIndex(0)
                  }}
                  onKeyDown={handleListKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label="Buscar opções"
                  aria-controls={listboxId}
                  aria-activedescendant={activeOption ? `${listboxId}-option-${activeIndex}` : undefined}
                  className="h-9 min-w-0 flex-1 bg-transparent text-[13px] font-semibold text-ink placeholder:text-ink-soft focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="scrollbar-app max-h-64 overflow-y-auto py-0.5" tabIndex={-1}>
            {filteredOptions.length === 0 ? (
              <p className="m-0 px-3 py-2.5 text-[13px] font-bold text-ink-muted">Nenhuma opção encontrada</p>
            ) : (
              filteredOptions.map((option, index) => {
                const previous = filteredOptions[index - 1]
                const showGroup = option.group && option.group !== previous?.group
                const isActive = index === activeIndex
                const isSelected = option.value === selectedValue
                return (
                  <div key={`${option.group ?? 'default'}-${option.value}-${index}`}>
                    {showGroup && (
                      <div className="px-3 pb-1 pt-2 text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink-soft">
                        {option.group}
                      </div>
                    )}
                    <button
                      id={`${listboxId}-option-${index}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      disabled={option.disabled}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(option)}
                      className={`flex min-h-10 w-full items-center gap-2 rounded-[9px] px-3 py-2 text-left text-[13.5px] ${boldOptions ? 'font-bold' : 'font-medium'} transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        isActive || isSelected ? 'bg-brand-soft text-brand-dark' : 'text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      <span className="min-w-0 flex-1 break-words">{option.label}</span>
                      {isSelected && <Icon name="check" aria-hidden="true" className="shrink-0 text-[17px] text-brand-site" />}
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export type { SelectProps }
