/**
 * score-sparkline.tsx — sparkline SVG da evolução do score de vistoria.
 *
 * Visualização pura, sem novo campo de contrato: recebe pontos `{ date, score }`
 * já ordenados por data ascendente pelo chamador. A linha tracejada marca o
 * limiar de atenção (70) e cada vistoria vira um ponto. Compartilhado entre o
 * perfil do equipamento (autenticado) e o dossiê público.
 */
export function ScoreSparkline({ points }: { points: Array<{ date: string; score: number }> }) {
  const W = 320
  const H = 64
  const PAD = 6
  const x = (i: number) => PAD + (i / (points.length - 1)) * (W - 2 * PAD)
  const y = (score: number) => H - PAD - (Math.max(0, Math.min(100, score)) / 100) * (H - 2 * PAD)
  const dots = points.map((p, i) => `${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ')

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-auto w-full"
      role="img"
      aria-label={`Evolução do score em ${points.length} vistorias`}
      preserveAspectRatio="none"
    >
      <line x1={PAD} y1={y(70)} x2={W - PAD} y2={y(70)} className="stroke-danger" strokeWidth={1} strokeDasharray="4 4" />
      <polyline points={dots} className="stroke-success" strokeWidth={2} fill="none" />
      {points.map((p, i) => (
        <circle key={`${p.date}-${i}`} cx={x(i)} cy={y(p.score)} r={3} className="fill-success" />
      ))}
    </svg>
  )
}
