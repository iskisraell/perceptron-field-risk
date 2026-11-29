/**
 * Stepper.tsx — progresso do wizard em 4 passos (spec UX §2).
 * Mobile-first; mostra o passo atual e os já concluídos. Não navega sozinho
 * (a navegação de voltar é feita pelos botões do rodapé).
 */

const STEP_LABELS = ['Equipamento', 'Checklist', 'Fotos', 'Revisão'] as const

interface Props {
  current: number
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
      <path
        d="M3 8.5 6.2 11.5 13 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Stepper({ current }: Props) {
  return (
    <ol className="mb-7 flex list-none gap-1.5 p-0" aria-label="Progresso da vistoria">
      {STEP_LABELS.map((label, i) => {
        const step = i + 1
        const state = step < current ? 'done' : step === current ? 'active' : 'todo'
        const active = state === 'active'
        const done = state === 'done'
        return (
          <li
            key={label}
            className={`flex min-h-12 flex-1 items-center gap-2 rounded-[10px] border px-3 py-2.5 text-[13px] ${
              active ? 'border-brand bg-brand-soft text-ink' : done ? 'border-line bg-surface-subtle text-ink' : 'border-line bg-surface-subtle text-ink-muted'
            }`}
            aria-current={active ? 'step' : undefined}
          >
            <span
              className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full text-[13px] font-bold ${
                done
                  ? 'border border-success text-success'
                  : active
                    ? 'border border-brand-site bg-brand-site text-white'
                    : 'border border-line text-ink-muted'
              }`}
            >
              {done ? <CheckIcon /> : step}
            </span>
            <span className="hidden min-[521px]:inline">{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
