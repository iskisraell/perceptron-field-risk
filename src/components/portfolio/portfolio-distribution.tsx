/**
 * portfolio-distribution.tsx — distribuição por classificação do portfólio (P0.5).
 *
 * O backend devolve `{ classification, count }` por classificação (BAIXO/MODERADO/
 * ALTO/CRITICO). A UI só formata barras proporcionais — nunca calcula classificação.
 */
import type { AnalystPortfolio, Classification } from '../../lib/api'
import { classificationColor, classificationLabel } from '../../lib/format'
import { Card } from '../ui/Card'

const ORDER: Classification[] = ['BAIXO', 'MODERADO', 'ALTO', 'CRITICO']

export function PortfolioDistribution({ portfolio }: { portfolio: AnalystPortfolio }) {
  const dist = portfolio.distribution
  const total = dist.reduce((acc, d) => acc + d.count, 0)
  const byClass = new Map<Classification, number>(dist.map((d) => [d.classification, d.count]))

  return (
    <Card className="p-5">
      <h3 className="m-0 mb-4 text-[15px] font-extrabold text-ink">Distribuição por classificação</h3>
      {total === 0 ? (
        <p className="m-0 text-[14px] text-ink-muted">Sem vistorias no portfólio.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {ORDER.map((classification) => {
            const count = byClass.get(classification) ?? 0
            const pct = Math.round((count / total) * 100)
            return (
              <li key={classification} className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between gap-2 text-[13.5px]">
                  <span className="font-bold text-ink">{classificationLabel(classification)}</span>
                  <span className="font-extrabold text-ink-soft">
                    {count} · {pct}%
                  </span>
                </span>
                <span className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                  <span
                    className="block h-full rounded-full transition-all duration-500"
                    style={{ width: `${pct}%`, backgroundColor: classificationColor(classification) }}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
