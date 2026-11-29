import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Classification, Inspection } from '../../lib/api'
import { classificationLabel, formatDate, formatDateTime } from '../../lib/format'
import { Card } from '../ui/Card'
import { Chip, type ChipTone } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { InspectionStatusBadge } from '../ui/StatusBadge'
import { ScoreRing } from '../ui/ScoreRing'

const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  BAIXO: 'green',
  MODERADO: 'amber',
  ALTO: 'red',
  CRITICO: 'red',
}

function dayKey(value?: string): string {
  if (!value) return 'sem-data'
  const date = new Date(value)
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
}

function Thumbnail({ inspection, url, loading }: { inspection: Inspection; url?: string; loading: boolean }) {
  const label = 'Evidência da vistoria de ' + (inspection.occurredAt ? formatDateTime(inspection.occurredAt) : 'data não informada')
  // Guarda a URL que falhou. Comparar com a prop atual reseta o erro
  // automaticamente quando uma nova vistoria ocupa a mesma célula, sem
  // disparar um novo carregamento para a mesma URL já conhecida como quebrada.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const failed = url != null && url !== '' && failedUrl === url
  return (
    <div className="relative aspect-[4/3] overflow-hidden rounded-[10px] bg-surface-subtle sm:aspect-[16/10]">
      {url && !failed ? (
        <img src={url} alt={label} loading="lazy" decoding="async" onError={() => setFailedUrl(url)} className="h-full w-full object-cover" />
      ) : failed || !loading ? (
        <div className="grid h-full w-full place-items-center text-ink-soft" role="img" aria-label="Evidência indisponível">
          <Icon name="photo_camera" className="text-[25px]" />
        </div>
      ) : (
        <div className="h-full w-full animate-pulse bg-line/35" role="img" aria-label="Carregando evidência" />
      )}
    </div>
  )
}

export function InspectionTimeline({
  inspections,
  equipmentNames,
  thumbnailUrls,
  thumbnailsLoading,
}: {
  inspections: Inspection[]
  equipmentNames: Record<string, string>
  thumbnailUrls: Record<string, string>
  thumbnailsLoading: boolean
}) {
  const groups = useMemo(() => {
    const sorted = [...inspections].sort((a, b) => new Date(b.occurredAt ?? 0).getTime() - new Date(a.occurredAt ?? 0).getTime())
    const map = new Map<string, Inspection[]>()
    for (const inspection of sorted) {
      const key = dayKey(inspection.occurredAt)
      const list = map.get(key) ?? []
      list.push(inspection)
      map.set(key, list)
    }
    return [...map.entries()]
  }, [inspections])

  return (
    <div className="flex flex-col gap-6">
      {groups.map(([day, list]) => (
        <section key={day} className="flex flex-col gap-2.5">
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand">
              {day === 'sem-data' ? 'Data não informada' : formatDate(day + 'T12:00:00')}
            </span>
            <span className="h-px flex-1 bg-line" />
            <span className="text-[12px] font-semibold text-ink-soft">
              {list.length} {list.length === 1 ? 'vistoria' : 'vistorias'}
            </span>
          </div>

          <ol className="relative ml-2 flex flex-col gap-2.5 border-l border-line pl-5">
            {list.map((inspection) => {
              const analysis = inspection.geminiAnalysis
              const classification = analysis?.classification ?? inspection.scoreSnapshot?.classification
              const score = analysis?.riskScore ?? inspection.scoreSnapshot?.riskScore
              const equipmentName = equipmentNames[inspection.equipmentId] ?? 'Equipamento'
              const divergenceCount = analysis?.divergence?.length ?? 0

              return (
                <li key={inspection.id} className="relative">
                  <span className="absolute -left-[26px] top-5 size-2.5 rounded-full border-2 border-surface bg-brand" aria-hidden="true" />
                  <Link
                    to={'/inspections/' + inspection.id}
                    className="group block rounded-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                    aria-label={'Abrir vistoria de ' + equipmentName + ' em ' + (inspection.occurredAt ? formatDateTime(inspection.occurredAt) : 'data não informada')}
                  >
                    <Card hover className="grid min-w-0 gap-3 overflow-hidden p-3 sm:grid-cols-[104px_minmax(0,1fr)_auto] sm:items-center">
                      <Thumbnail inspection={inspection} url={thumbnailUrls[inspection.id]} loading={thumbnailsLoading} />

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                          <div className="min-w-0 flex-[1_1_180px]">
                            <span className="block break-words text-[15px] font-extrabold text-ink">{equipmentName}</span>
                            <span className="block text-[12.5px] text-ink-muted">
                              {inspection.occurredAt ? formatDateTime(inspection.occurredAt) : 'Data não informada'}
                              {' · '}{inspection.operationMode === 'CAMPO' ? 'Campo' : 'Transporte'}
                            </span>
                          </div>
                          <div className="shrink-0">
                            <InspectionStatusBadge status={inspection.status} />
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {classification && <Chip tone={CLASSIFICATION_TONE[classification]}>{classificationLabel(classification)}</Chip>}
                          {divergenceCount > 0 && <Chip tone="amber">{divergenceCount} divergência{divergenceCount === 1 ? '' : 's'}</Chip>}
                          {analysis?.needs_human_review && <Chip tone="red">Revisão humana</Chip>}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end">
                        {score != null ? <ScoreRing score={score} size={58} /> : <span className="text-[12px] font-semibold text-ink-soft">Score pendente</span>}
                        <span className="inline-flex items-center gap-1 text-[12px] font-bold text-brand-dark">
                          Abrir <Icon name="chevron_right" className="text-[16px] transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </Card>
                  </Link>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}
