/**
 * ConsoleSettings.tsx — segmento de configuração do console interno (DATA_ADMIN_DEMO).
 *
 * Superfície de configuração GLOBAL segmentada por papel. Consome o que já existe:
 * - GET /api/admin/overview → estado do pipeline (workers reais).
 * - GET /api/admin/orgs     → total de organizações/clientes (S16).
 * A "política do produto" (base mínima, janela, selo humano, retenção) é exibida
 * como informação atual do produto (contratos-canonicos), sem modelo de config novo.
 * O frontend é consumidor fiel: nenhum número inventado.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { apiClient, isApiError, type AdminOverview } from '../../lib/api'
import { SETTINGS } from '../../lib/copy'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { PageHeader } from '../ui/PageHeader'
import { Reveal } from '../ui/Reveal'

function SettingsRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <span className="text-[13.5px] font-semibold text-ink-muted">{label}</span>
      <span className="text-right text-[13.5px] font-bold text-ink">{value}</span>
    </div>
  )
}

function SectionCard({
  title,
  desc,
  children,
}: {
  title: string
  desc?: string
  children: ReactNode
}) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <h2 className="m-0 text-[15px] font-extrabold uppercase tracking-[0.08em] text-ink">{title}</h2>
        {desc && <p className="m-0 mt-1 text-[13px] leading-[1.55] text-ink-muted">{desc}</p>}
      </div>
      <div className="flex flex-col">{children}</div>
    </Card>
  )
}

export function ConsoleSettings() {
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [orgsTotal, setOrgsTotal] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [ov, orgs] = await Promise.all([
          apiClient.admin.overview(),
          apiClient.admin.listOrgs({ pageSize: 1 }),
        ])
        if (cancelled) return
        setOverview(ov)
        setOrgsTotal(orgs.total)
        setError(null)
      } catch (err) {
        if (!cancelled) {
          setError(isApiError(err) ? err.message : 'Não foi possível carregar a configuração.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const isDev = import.meta.env.DEV
  const dash = loading ? '…' : SETTINGS.semOverview

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        eyebrow={SETTINGS.eyebrow}
        title={SETTINGS.title}
        meta={SETTINGS.metaConsole}
        actions={
          <Button to="/admin" variant="ghost" size="sm">
            <Icon name="arrow_back" className="text-[16px]" />
            {SETTINGS.abrirConsole}
          </Button>
        }
      />

      {error && (
        <p
          role="alert"
          className="m-0 rounded-[10px] border border-danger bg-danger-soft px-3.5 py-2.5 text-[13.5px] text-danger-dark"
        >
          {error}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Reveal>
          <SectionCard title={SETTINGS.ambiente}>
            <SettingsRow label={SETTINGS.ambiente} value={isDev ? SETTINGS.ambienteDev : SETTINGS.ambienteProd} />
            <SettingsRow label={SETTINGS.webhook} value={SETTINGS.webhookPath} />
            <SettingsRow label={SETTINGS.assinatura} value={SETTINGS.assinaturaStatus} />
          </SectionCard>
        </Reveal>

        <Reveal delay={0.05}>
          <SectionCard title={SETTINGS.organizacoes} desc={SETTINGS.organizacoesDesc}>
            <SettingsRow
              label={SETTINGS.organizacoes}
              value={orgsTotal == null ? dash : String(orgsTotal)}
            />
            <div className="pt-2">
              <Button to="/admin#clientes" variant="ghost" size="sm">
                <Icon name="business" className="text-[16px]" />
                {SETTINGS.verConsole}
              </Button>
            </div>
          </SectionCard>
        </Reveal>
      </div>

      <Reveal delay={0.1}>
        <SectionCard title={SETTINGS.integracoes}>
          <SettingsRow
            label={SETTINGS.pipeline}
            value={overview ? overview.workers.pipeline : dash}
          />
          <SettingsRow
            label={SETTINGS.analiseEvidencia}
            value={overview ? overview.workers.evidenceAnalysis : dash}
          />
        </SectionCard>
      </Reveal>

      <Reveal delay={0.15}>
        <SectionCard title={SETTINGS.politicaProduto} desc={SETTINGS.politicaDesc}>
          <SettingsRow label={SETTINGS.baseMinima} value={SETTINGS.baseMinimaVal} />
          <SettingsRow label={SETTINGS.janelaPerfil} value={SETTINGS.janelaPerfilVal} />
          <SettingsRow label={SETTINGS.seloHumano} value={SETTINGS.seloHumanoVal} />
          <SettingsRow label={SETTINGS.retencao} value={SETTINGS.retencaoVal} />
        </SectionCard>
      </Reveal>
    </section>
  )
}
