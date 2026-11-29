/**
 * ConsentCard.tsx — consentimento LGPD (spec UX §2.4 Bloco C).
 * Opt-in explícito, não pré-marcado. Não é possível concluir sem o aceite.
 * O aceite é registrado no rascunho local (consentVersion) — ver open question
 * sobre persistência auditável no backend (audit_log, action LGPD_CONSENT).
 */

import { Button } from '../ui/Button'

interface Props {
  accepted: boolean
  onAccept: () => void
}

export function ConsentCard({ accepted, onAccept }: Props) {
  return (
    <section className="rounded-[15px] border border-brand bg-surface p-4">
      <h3 className="mb-2 text-lg font-extrabold text-ink">Consentimento LGPD</h3>
      <p className="mb-2.5 text-sm text-ink">
        Autorizo a Sompo a processar as fotos, o checklist, a localização e os dados deste equipamento
        para avaliação de risco e emissão do Selo (CPC).
      </p>
      <p className="mb-2.5 text-[12.5px] text-ink-muted">
        Base legal: legítimo interesse e consentimento do titular na emissão do Selo.
      </p>
      <p className="mb-2.5 text-[12.5px] text-ink-muted">
        Removemos os metadados das fotos antes do envio. Fotos e dados são usados apenas para a vistoria.
      </p>

      {!accepted ? (
        <Button className="w-full" onClick={onAccept}>
          Autorizo o processamento
        </Button>
      ) : (
        <p className="m-0 font-bold text-success">Consentimento registrado ✓</p>
      )}
    </section>
  )
}
