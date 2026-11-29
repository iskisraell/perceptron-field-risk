/**
 * Landing.tsx — entrada do produto (assinado fora).
 * Copy humanizada em pt-BR, sem travessões. O loop que vende:
 * vistoria guiada → perfil de saúde → Selo Sompo.
 */
import { Show, SignInButton, SignUpButton } from '@clerk/react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Icon, type IconName } from '../components/ui/Icon'
import { Reveal } from '../components/ui/Reveal'
import { LANDING } from '../lib/copy'

const CARD_ICONS: IconName[] = ['swap_horiz', 'monitoring', 'verified']

export function Landing() {
  return (
    <section className="relative overflow-hidden px-2 pb-8 pt-[72px]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-40 -top-60 size-[640px] rounded-full bg-[radial-gradient(circle,rgba(223,8,42,0.10)_0%,rgba(223,8,42,0)_62%)]"
      />
      <div className="relative">
        <Reveal>
          <p className="mb-3 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-brand">
            <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-brand-site" />
            {LANDING.eyebrow}
          </p>
        </Reveal>

        <Reveal delay={0.06}>
          <h1 className="max-w-[760px] text-[clamp(40px,7vw,72px)] font-extrabold leading-[0.98] tracking-[-0.03em] text-ink">
            {LANDING.titleStart} <em className="not-italic text-brand">{LANDING.titleAccent}</em>
          </h1>
        </Reveal>

        <Reveal delay={0.12}>
          <p className="mt-6 max-w-[560px] text-lg leading-[1.65] text-ink-muted">{LANDING.lead}</p>
        </Reveal>

        <Reveal delay={0.18}>
          <div className="mt-8 flex flex-wrap gap-3 pb-14">
            <Show when="signed-out">
              <SignInButton mode="modal">
                <Button variant="outline">{LANDING.entrar}</Button>
              </SignInButton>
              <SignUpButton mode="modal">
                <Button variant="primary">{LANDING.criarConta}</Button>
              </SignUpButton>
            </Show>
          </div>
        </Reveal>

        <div className="grid gap-4 md:grid-cols-3">
          {LANDING.cards.map((card, i) => (
            <Reveal key={card.titulo} delay={0.22 + i * 0.07} className="h-full">
              <Card hover className="flex h-full flex-col p-6">
                <span className="mb-4 inline-grid size-11 place-items-center rounded-[13px] bg-brand-soft text-brand">
                  <Icon name={CARD_ICONS[i] ?? 'check'} className="text-[22px]" />
                </span>
                <h3 className="mb-2 text-[18px] font-extrabold tracking-tight text-ink">{card.titulo}</h3>
                <p className="m-0 text-[14.5px] leading-[1.6] text-ink-muted">{card.texto}</p>
              </Card>
            </Reveal>
          ))}
        </div>

        <Reveal delay={0.4}>
          <p className="mt-10 flex items-center gap-2.5 text-[13px] text-ink-soft">
            <Icon name="check_circle" className="text-success text-[16px]" />
            {LANDING.trustNote}
          </p>
        </Reveal>
      </div>
    </section>
  )
}
