/**
 * section-nav.tsx — trilha de bullets fixa pra navegar entre os 5 blocos da
 * Visão Geral. Clique pula direto pro bloco; o bullet ativo segue o scroll
 * (IntersectionObserver), então também serve de indicador de "onde eu estou".
 */
import { useEffect, useState } from 'react'

export interface DashboardSection {
  id: string
  label: string
}

export const DASHBOARD_SECTIONS: DashboardSection[] = [
  { id: 'secao-veredito', label: 'Risco da operação' },
  { id: 'secao-clima', label: 'Onde pesa o clima' },
  { id: 'secao-acao', label: 'O que fazer' },
  { id: 'secao-detalhe', label: 'Detalhe da frota' },
  { id: 'secao-tendencia', label: 'Evolução' },
]

export function SectionNav() {
  const [activeId, setActiveId] = useState(DASHBOARD_SECTIONS[0].id)

  useEffect(() => {
    const elements = DASHBOARD_SECTIONS.map((section) => document.getElementById(section.id)).filter((el): el is HTMLElement => el != null)
    if (elements.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible.length > 0) setActiveId(visible[0].target.id)
      },
      { rootMargin: '-15% 0px -70% 0px', threshold: 0 },
    )
    elements.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [])

  return (
    <nav aria-label="Navegar entre seções da visão geral" className="pointer-events-none fixed right-4 top-1/2 z-40 hidden -translate-y-1/2 lg:block">
      <ul className="pointer-events-auto flex flex-col items-center gap-3 rounded-full border border-line bg-surface/90 px-2 py-3 shadow-card backdrop-blur">
        {DASHBOARD_SECTIONS.map((section) => {
          const isActive = section.id === activeId
          return (
            <li key={section.id} className="group relative">
              <button
                type="button"
                aria-label={`Ir para: ${section.label}`}
                aria-current={isActive}
                onClick={() => document.getElementById(section.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className={`block size-2.5 rounded-full transition-all duration-200 ${isActive ? 'scale-125 bg-brand-site' : 'bg-ink-soft/30 hover:bg-ink-soft/60'}`}
              />
              <span className="pointer-events-none absolute right-full top-1/2 mr-2.5 -translate-y-1/2 whitespace-nowrap rounded-[8px] bg-ink px-2.5 py-1 text-[11px] font-bold text-surface opacity-0 shadow-card transition-opacity duration-150 group-hover:opacity-100">
                {section.label}
              </span>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
