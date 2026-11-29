/**
 * hydric-risk-view.tsx — leitura da aba Hídrico da Investigação de Risco.
 *
 * O risco hídrico tem duas camadas, e o produto não as confunde (ADR-0004):
 *
 *   - EXPOSIÇÃO — a fazenda está perto de um corpo d'água? É proximidade de
 *     polígono (base ANA de massas d'água). Ainda não integrada: a tabela
 *     `massas_dagua` e a `fn_risco_hidrico` são ticket aberto.
 *   - EVENTO — o rio está transbordando agora? É vazão fluvial real, do GloFAS
 *     (Copernicus) via Open-Meteo Flood, já persistida em FR_HYDRIC_SNAPSHOTS.
 *
 * Estar perto de um rio não é o mesmo que o rio estar cheio — por isso as duas
 * camadas aparecem separadas na tela, com o estado real de cada uma. Só a
 * camada de evento tem número; a de exposição se declara pendente em vez de
 * fingir um dado que o backend não produz.
 *
 * Os limiares (1.500 / 3.000 m³/s) espelham `classifyFlood` em
 * `server/src/lib/weather.ts` — a UI não reclassifica risco (ADR-0004), só
 * desenha onde cada fazenda cai na régua que o backend decidiu.
 */
import type { Equipment } from '../../lib/api'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { InfoTooltip } from '../ui/InfoTooltip'
import type { FarmWeatherRow } from '../overview/use-farms-weather'

/** Espelham `classifyFlood` no backend — mudou lá, muda aqui. */
const DISCHARGE_MEDIUM = 1500
const DISCHARGE_HIGH = 3000

const FLOOD_RISK_LABEL: Record<string, string> = { LOW: 'Baixo', MEDIUM: 'Médio', HIGH: 'Alto' }
const FLOOD_RISK_TONE: Record<string, ChipTone> = { LOW: 'green', MEDIUM: 'amber', HIGH: 'red' }
const FLOOD_BAR: Record<string, string> = { LOW: 'bg-success', MEDIUM: 'bg-warning', HIGH: 'bg-danger' }

export interface HydricFarmRow {
  farmId: string
  farmName: string
  riverDischarge: number | null
  floodRisk: string
  /** Máquinas que estão nessa fazenda agora — o que efetivamente está exposto. */
  equipmentHere: Equipment[]
}

/**
 * Linhas com leitura hídrica utilizável — sem `UNAVAILABLE`, que não diz nada
 * ao produtor — já cruzadas com a frota alocada em cada fazenda: risco de
 * enchente sem saber o que está no local não vira decisão.
 */
export function buildHydricRows(weatherRows: FarmWeatherRow[], equipment: Equipment[]): HydricFarmRow[] {
  return weatherRows
    .filter((row) => row.state?.floodRisk && row.state.floodRisk !== 'UNAVAILABLE')
    .map((row) => ({
      farmId: row.farmId,
      farmName: row.farmName,
      riverDischarge: row.state!.riverDischarge,
      floodRisk: row.state!.floodRisk!,
      equipmentHere: equipment.filter((item) => item.currentFarmId === row.farmId),
    }))
    .sort((a, b) => (b.riverDischarge ?? 0) - (a.riverDischarge ?? 0))
}

/**
 * Banner de fazendas em local de risco: a consulta de vazão é feita nas
 * coordenadas da própria fazenda, então `MEDIUM`/`HIGH` significa que o
 * endereço cadastrado está em área de risco de enchente agora.
 */
function FloodAlertBanner({ rows }: { rows: HydricFarmRow[] }) {
  const atRisk = rows.filter((row) => row.floodRisk === 'HIGH' || row.floodRisk === 'MEDIUM')
  if (atRisk.length === 0) return null

  const critical = atRisk.filter((row) => row.floodRisk === 'HIGH')
  const tone = critical.length > 0
    ? { border: 'border-danger/30', bg: 'bg-danger-soft', text: 'text-danger-dark', icon: 'flood' }
    : { border: 'border-warning/30', bg: 'bg-warning-soft', text: 'text-warning-dark', icon: 'water' }
  const exposed = atRisk.reduce((total, row) => total + row.equipmentHere.length, 0)

  return (
    <div className={`flex items-start gap-3 rounded-[12px] border ${tone.border} ${tone.bg} px-4 py-3.5`}>
      <Icon name={tone.icon} className={`mt-0.5 shrink-0 text-[19px] ${tone.text}`} />
      <div className="min-w-0">
        <p className={`m-0 text-[13px] font-extrabold ${tone.text}`}>
          {atRisk.length === 1
            ? '1 fazenda em área de risco de enchente agora'
            : `${atRisk.length} fazendas em área de risco de enchente agora`}
          {exposed > 0 && ` · ${exposed} ${exposed === 1 ? 'máquina no local' : 'máquinas no local'}`}
        </p>
        <p className={`m-0 mt-1 text-[12px] font-semibold leading-snug ${tone.text}`}>
          {atRisk
            .map((row) => `${row.farmName} (${FLOOD_RISK_LABEL[row.floodRisk] ?? row.floodRisk}${row.equipmentHere.length > 0 ? `, ${row.equipmentHere.length} máq.` : ', sem máquina'})`)
            .join(' · ')}
          {' — '}vale revisar rotas de escoamento e o posicionamento das máquinas antes de operar.
        </p>
      </div>
    </div>
  )
}

/** As duas camadas, lado a lado, cada uma com seu estado real de integração. */
function LayersCard() {
  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Como lemos risco hídrico</p>
          <h3 className="m-0 mt-1.5 text-[17px] font-extrabold tracking-tight text-ink">
            Estar perto de um rio não é o rio transbordar
          </h3>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="layers" className="text-[20px]" />
        </span>
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[12px] border border-line bg-surface-subtle/55 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-extrabold text-ink">Exposição</span>
            <Chip tone="neutral">Próxima entrega</Chip>
          </div>
          <p className="m-0 mt-2 text-[11.5px] leading-snug text-ink-muted">
            A fazenda está perto de um corpo d'água? Proximidade de polígono, da base de massas d'água da ANA.
          </p>
        </div>

        <div className="rounded-[12px] border border-line bg-surface-subtle/55 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-extrabold text-ink">Evento</span>
            <Chip tone="green">Ao vivo</Chip>
          </div>
          <p className="m-0 mt-2 text-[11.5px] leading-snug text-ink-muted">
            O rio está cheio agora? Vazão fluvial real do GloFAS (Copernicus), via Open-Meteo Flood.
          </p>
        </div>
      </div>
    </Card>
  )
}

/** Vazão por fazenda, com os limiares do backend desenhados na régua. */
function DischargeChart({ rows }: { rows: HydricFarmRow[] }) {
  const measured = rows.filter((row) => row.riverDischarge != null)
  const peak = Math.max(0, ...measured.map((row) => row.riverDischarge ?? 0))
  // A escala segue o dado, não o limiar de enchente: rio pequeno tem vazão de
  // poucos m³/s, e ancorar a régua nos 3.000 m³/s do risco alto transformaria
  // toda barra real num traço invisível. Quando o pico é baixo, os limiares
  // ficam fora da régua e viram uma frase embaixo, em vez de marcador.
  const thresholdsVisible = peak >= DISCHARGE_MEDIUM * 0.5
  const scaleMax = thresholdsVisible ? Math.max(DISCHARGE_HIGH * 1.2, peak * 1.1) : Math.max(peak * 1.25, 0.5)
  const pct = (value: number) => (value / scaleMax) * 100
  // Vazão pequena precisa de casa decimal: 0,06 m³/s arredondado vira "0".
  const fmt = (value: number) =>
    value.toLocaleString('pt-BR', { maximumFractionDigits: value < 10 ? 2 : value < 100 ? 1 : 0 })

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Camada de evento</p>
          <h3 className="m-0 mt-1.5 flex items-center gap-1.5 text-[17px] font-extrabold tracking-tight text-ink">
            Vazão de rio por fazenda
            <InfoTooltip
              text={`Vazão do rio mais próximo, medida nas coordenadas da fazenda. Acima de ${DISCHARGE_MEDIUM.toLocaleString('pt-BR')} m³/s o risco sobe para médio; acima de ${DISCHARGE_HIGH.toLocaleString('pt-BR')} m³/s, para alto. Fonte: GloFAS/Copernicus via Open-Meteo Flood.`}
              size="sm"
            />
          </h3>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-brand-soft text-brand-dark">
          <Icon name="water" className="text-[20px]" />
        </span>
      </div>

      {measured.length === 0 ? (
        <p className="m-0 mt-5 text-[13.5px] text-ink-muted">Sem leitura de vazão de rio no filtro atual.</p>
      ) : (
        <>
          <div className="mt-5 flex flex-col gap-3.5">
            {measured.map((row) => {
              const atRisk = row.floodRisk === 'HIGH' || row.floodRisk === 'MEDIUM'
              return (
                <div key={row.farmId} className="min-w-0">
                  <div className="flex items-center gap-3">
                    <span className="w-[110px] shrink-0 truncate text-[12px] font-bold text-ink" title={row.farmName}>
                      {row.farmName}
                    </span>
                    <div className="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                      <span
                        className={`block h-full rounded-full transition-[width] duration-500 ${FLOOD_BAR[row.floodRisk] ?? 'bg-line-strong'}`}
                        style={{ width: `${Math.max(2, pct(row.riverDischarge!))}%` }}
                      />
                      {/* Limiares do backend: onde o risco muda de faixa. Só
                          desenhados quando caem dentro da régua. */}
                      {thresholdsVisible && (
                        <>
                          <span className="absolute inset-y-0 w-px bg-warning-dark/45" style={{ left: `${pct(DISCHARGE_MEDIUM)}%` }} />
                          <span className="absolute inset-y-0 w-px bg-danger-dark/45" style={{ left: `${pct(DISCHARGE_HIGH)}%` }} />
                        </>
                      )}
                    </div>
                    <span className="w-[86px] shrink-0 text-right text-[12px] font-extrabold tabular-nums text-ink-soft">
                      {fmt(row.riverDischarge!)} m³/s
                    </span>
                    <Chip tone={FLOOD_RISK_TONE[row.floodRisk] ?? 'neutral'}>{FLOOD_RISK_LABEL[row.floodRisk] ?? row.floodRisk}</Chip>
                  </div>

                  {/* O que está no local: só abre onde o risco justifica a
                      leitura — em fazenda de risco baixo isso seria ruído. */}
                  {atRisk && (
                    <div className="ml-[122px] mt-1.5 flex flex-wrap items-center gap-1.5">
                      {row.equipmentHere.length === 0 ? (
                        <span className="text-[11px] font-semibold text-ink-soft">Nenhuma máquina alocada nessa fazenda agora.</span>
                      ) : (
                        <>
                          <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-ink-soft">No local:</span>
                          {row.equipmentHere.map((item) => (
                            <span
                              key={item.id}
                              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-subtle px-2 py-0.5 text-[11px] font-bold text-ink"
                            >
                              <Icon name="agriculture" className="text-[12px] text-ink-soft" />
                              {item.make} {item.model}
                            </span>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="mt-4 border-t border-line pt-3 text-[11px] font-bold text-ink-soft">
            {thresholdsVisible ? (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-px bg-warning-dark/70" /> Médio a partir de {DISCHARGE_MEDIUM.toLocaleString('pt-BR')} m³/s
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-3 w-px bg-danger-dark/70" /> Alto a partir de {DISCHARGE_HIGH.toLocaleString('pt-BR')} m³/s
                </span>
              </div>
            ) : (
              // Sem essa frase, a barra cheia de um rio de 2 m³/s poderia ser
              // lida como "vazão no limite" — a régua aqui é relativa.
              <p className="m-0 font-semibold leading-snug text-ink-muted">
                Escala relativa ao maior valor lido ({fmt(peak)} m³/s). Todas as fazendas estão muito abaixo
                do limiar de risco médio ({DISCHARGE_MEDIUM.toLocaleString('pt-BR')} m³/s), então os marcadores
                de enchente ficam fora desta régua.
              </p>
            )}
          </div>
        </>
      )}
    </Card>
  )
}

export function HydricRiskView({
  weatherRows,
  equipment,
  loading,
}: {
  weatherRows: FarmWeatherRow[]
  /** Frota do produtor — cruzada por `currentFarmId` pra dizer o que está exposto em cada fazenda. */
  equipment: Equipment[]
  loading: boolean
}) {
  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        {Array.from({ length: 2 }).map((_, index) => (
          <div key={index} className="h-44 animate-pulse rounded-[15px] bg-surface-subtle" />
        ))}
      </div>
    )
  }

  const rows = buildHydricRows(weatherRows, equipment)

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <FloodAlertBanner rows={rows} />
      <DischargeChart rows={rows} />
      <LayersCard />
    </div>
  )
}
