/**
 * History.tsx — rota compatível para o histórico de vistorias.
 *
 * A experiência principal agora está na aba Histórico de Análises. Esta rota
 * continua disponível para links antigos e abre o mesmo painel completo.
 */
import { useFarm } from '../components/shell/FarmContext'
import { InspectionHistoryPanel } from '../components/analises/inspection-history-panel'
import { Button } from '../components/ui/Button'
import { Icon } from '../components/ui/Icon'
import { PageHeader } from '../components/ui/PageHeader'
import { Reveal } from '../components/ui/Reveal'
import { ROLES_LABEL } from '../lib/copy'

export function History() {
  const { currentFarm } = useFarm()

  return (
    <section className="mx-auto flex w-full max-w-[940px] flex-col gap-4">
      <Reveal>
        <div className="self-start">
          <Button to="/fleet" variant="ghost" size="sm">
            <Icon name="arrow_back" className="text-[17px]" />
            Voltar à frota
          </Button>
        </div>
        <PageHeader
          eyebrow={ROLES_LABEL.RURAL_USER + ' · Histórico'}
          title="Histórico de vistorias"
          meta={currentFarm?.name}
        />
        <p className="m-0 max-w-[720px] text-[14px] leading-relaxed text-ink-muted">
          Veja as vistorias da fazenda e abra qualquer registro para consultar fotos, checklist e análise.
        </p>
      </Reveal>

      <InspectionHistoryPanel />
    </section>
  )
}
