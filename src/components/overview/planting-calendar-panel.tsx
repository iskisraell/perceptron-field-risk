/**
 * planting-calendar-panel.tsx — janela de plantio indicada (ZARC/MAPA) cruzada
 * com risco climático previsto, no mesmo padrão do card "Plantio × risco
 * climático" da Investigação de Risco (`PlantingRiskCalendarCard`) — mesmo
 * visual nas duas telas, só muda a fonte do risco (aqui é a previsão pública
 * de 7 dias da própria fazenda) e aqui tem filtro de ano/mês, porque é a tela
 * onde o produtor planeja com mais antecedência.
 *
 * Calendário + mercado + selo vencendo moram num único Card, com delimitador
 * interno entre as partes — nada de quadrados soltos lado a lado.
 */
import { useMemo, useState } from 'react'
import type { Equipment, ExpiringSeal } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { isRiskDay } from '../riscos/climate-operation-data'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { Select } from '../ui/Select'
import { useFarmForecast } from './use-farm-forecast'
import { PlantingRiskCalendarCard, PLANTING_MONTH_NAME } from './planting-window-calendar'
import { usePlantingWindow } from './use-planting-window'

const YEAR_OPTIONS_COUNT = 5

/**
 * Só 3 referências externas reais (sem inventar preço/manchete): fonte
 * pública oficial + tema, não um número que o app não calcula. Genéricas de
 * propósito — não sabemos o link profundo exato de cada cultura, então
 * apontam pra home de cada instituição, que é estável.
 */
function marketLinks(cropName: string) {
  return [
    { theme: `Preço de ${cropName} e outras commodities`, source: 'CEPEA/Esalq', url: 'https://www.cepea.esalq.usp.br/br' },
    { theme: 'Boletins de safra e abastecimento', source: 'CONAB', url: 'https://www.conab.gov.br/' },
    { theme: 'Notícias do agronegócio', source: 'MAPA', url: 'https://www.gov.br/agricultura/pt-br' },
    { theme: 'Pesquisa e tecnologia agropecuária', source: 'Embrapa', url: 'https://www.embrapa.br/' },
    { theme: 'Levantamento da produção agrícola', source: 'IBGE', url: 'https://www.ibge.gov.br/' },
  ]
}

/** Mesmo fundo do item ativo do menu lateral (`bg-brand-soft` + `text-brand`) — reaproveita a cor de destaque do app, em vez de uma ilustração à parte. */
function FieldBanner() {
  return (
    <div className="flex h-[64px] w-full items-center gap-2 rounded-t-[13px] bg-brand-soft px-4">
      <Icon name="eco" className="text-[16px] text-brand" />
      <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.12em] text-brand">Mercado &amp; segmento</p>
    </div>
  )
}

/** Lista no molde de feed de notícia: fonte em cima (etiqueta pequena), manchete embaixo, sem ícone repetido em cada linha. */
function MarketInsights({ cropName }: { cropName: string }) {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-[13px] border border-line lg:w-[320px] lg:shrink-0">
      <FieldBanner />
      <div className="flex flex-col divide-y divide-line px-4 pb-1">
        {marketLinks(cropName).map((link) => (
          <a
            key={link.source}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-3 py-4 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-extrabold uppercase tracking-[0.06em] text-brand">{link.source}</span>
              <span className="mt-1 block text-[15px] font-normal leading-snug text-ink group-hover:underline">{link.theme}</span>
            </span>
            <Icon name="arrow_outward" className="shrink-0 text-[18px] text-ink-soft/60 transition-colors group-hover:text-brand-site" />
          </a>
        ))}
      </div>
    </div>
  )
}

export function PlantingCalendarPanel({ farmId, equipment, expiringSeals }: { farmId: string; equipment: Equipment[]; expiringSeals: ExpiringSeal[] }) {
  const { window: plantingWindow, loading, error } = usePlantingWindow(farmId)
  const { days: forecastDays } = useFarmForecast(farmId)
  const riskDates = useMemo(() => new Set(forecastDays.filter(isRiskDay).map((day) => day.date)), [forecastDays])
  const today = useMemo(() => new Date(), [])
  const currentYear = today.getUTCFullYear()
  const [viewYear, setViewYear] = useState(currentYear)
  const [viewMonth, setViewMonth] = useState(today.getUTCMonth())

  if (loading) return <Card className="p-5 sm:p-6"><div className="mx-auto h-64 w-full max-w-[320px] animate-pulse rounded-[15px] bg-surface-subtle" /></Card>
  if (error || !plantingWindow) return null

  function stepMonth(delta: number) {
    const absolute = viewMonth + delta
    setViewYear((y) => y + Math.floor(absolute / 12))
    setViewMonth(((absolute % 12) + 12) % 12)
  }

  const equipmentIds = new Set(equipment.filter((item) => item.currentFarmId === farmId).map((item) => item.id))
  const sealsInWindow = expiringSeals.filter((seal) => {
    if (!equipmentIds.has(seal.equipmentId)) return false
    const validUntil = new Date(seal.validUntil).getTime()
    return validUntil >= new Date(plantingWindow.windowStart).getTime() && validUntil <= new Date(plantingWindow.windowEnd).getTime()
  })

  return (
    <Card className="min-w-0 p-5 sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-stretch lg:divide-x lg:divide-line">
        <div className="min-w-0 flex-1 lg:pr-6">
          <PlantingRiskCalendarCard
            bare
            plantingWindow={plantingWindow}
            riskDates={riskDates}
            year={viewYear}
            month={viewMonth}
            onPrevMonth={() => stepMonth(-1)}
            onNextMonth={() => stepMonth(1)}
            headerExtra={
              <div className="flex items-center gap-1.5">
                <Select
                  tone="subtle"
                  boldOptions={false}
                  aria-label="Escolher mês"
                  value={String(viewMonth)}
                  onChange={(event) => setViewMonth(Number(event.target.value))}
                  className="!w-auto !min-w-[124px]"
                >
                  {PLANTING_MONTH_NAME.map((name, index) => <option key={name} value={String(index)}>{name.charAt(0).toUpperCase() + name.slice(1)}</option>)}
                </Select>
                <Select
                  tone="subtle"
                  boldOptions={false}
                  aria-label="Escolher ano"
                  value={String(viewYear)}
                  onChange={(event) => setViewYear(Number(event.target.value))}
                  className="!w-auto !min-w-[88px]"
                >
                  {Array.from({ length: YEAR_OPTIONS_COUNT }, (_, index) => currentYear + index).map((value) => (
                    <option key={value} value={String(value)}>{value}</option>
                  ))}
                </Select>
              </div>
            }
          />
        </div>
        <div className="lg:pl-6">
          <MarketInsights cropName={plantingWindow.cropName} />
        </div>
      </div>

      {sealsInWindow.length > 0 && (
        <div className="mt-4 flex items-start gap-3 border-t border-line pt-4 text-left">
          <Icon name="build" className="mt-0.5 shrink-0 text-[15px] text-warning-dark" />
          <p className="m-0 text-[11.5px] font-bold leading-snug text-warning-dark">
            {sealsInWindow.length === 1 ? '1 selo vence' : `${sealsInWindow.length} selos vencem`} durante essa janela ({sealsInWindow.map((seal) => `${seal.make} ${seal.model} em ${formatDate(seal.validUntil)}`).join(', ')}).
            {' '}Vale renovar antes da correria da colheita.
          </p>
        </div>
      )}
    </Card>
  )
}
