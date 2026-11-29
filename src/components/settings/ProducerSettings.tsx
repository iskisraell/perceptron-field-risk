/**
 * ProducerSettings.tsx — segmento de configuração do produtor (RURAL_USER).
 *
 * Perfil vem do Clerk (useUser), fazendas de GET /api/farms (via FarmContext do
 * shell), preferências de tema e identificador do dispositivo do store local
 * (IndexedDB). Sem modelo de config novo: o que não tem contrato vira display
 * informativo ou preferência local.
 */
import { useUser } from '@clerk/react'
import { useEffect, useState } from 'react'
import { ROLES_LABEL, SETTINGS } from '../../lib/copy'
import { apiClient } from '../../lib/api'
import { getSetting } from '../../lib/offline/queue'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { PageHeader } from '../ui/PageHeader'
import { Reveal } from '../ui/Reveal'
import { Select } from '../ui/Select'
import { ThemeToggle } from '../ui/ThemeToggle'
import { useFarm } from '../shell/FarmContext'
import { GeofenceEditor } from '../geofence/GeofenceEditor'

function SettingsRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <span className="text-[13.5px] font-semibold text-ink-muted">{label}</span>
      <span className="text-right text-[13.5px] font-bold text-ink">{value}</span>
    </div>
  )
}

export function ProducerSettings() {
  const { user } = useUser()
  const { farms, loading, currentFarmId, setCurrentFarmId } = useFarm()
  const [deviceId, setDeviceId] = useState<string | null>(null)
  // Fazenda cuja cerca está sendo olhada/editada — independente da fazenda
  // "principal" acima (trocar aqui não muda a fazenda padrão do produtor).
  const [geofenceFarmId, setGeofenceFarmId] = useState<string | null>(null)
  const [geofencePolygon, setGeofencePolygon] = useState<Array<{ lat: number; lng: number }> | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const id = await getSetting<string>('deviceId')
      if (!cancelled) setDeviceId(id)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Por padrão, a cerca mostrada é a da fazenda principal — mas a pessoa pode
  // trocar livremente pelo seletor abaixo, sem afetar a fazenda principal.
  useEffect(() => {
    if (geofenceFarmId || !currentFarmId) return
    setGeofenceFarmId(currentFarmId)
  }, [currentFarmId, geofenceFarmId])

  const geofenceFarm = farms.find((f) => f.id === geofenceFarmId) ?? null

  useEffect(() => {
    if (!geofenceFarm) {
      setGeofencePolygon(null)
      return
    }
    let cancelled = false
    void apiClient.geofence
      .get(geofenceFarm.id)
      .then((res) => {
        if (cancelled) return
        const poly = res.active?.polygon
        setGeofencePolygon(Array.isArray(poly) ? (poly as Array<{ lat: number; lng: number }>) : null)
      })
      .catch(() => {
        if (!cancelled) setGeofencePolygon(null)
      })
    return () => {
      cancelled = true
    }
  }, [geofenceFarm])

  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || '…'
  const email = user?.primaryEmailAddress?.emailAddress ?? '…'
  const role = user?.publicMetadata?.role
  const roleLabel = role ? (ROLES_LABEL[role] ?? role) : '…'

  return (
    <section className="flex flex-col gap-6">
      <PageHeader eyebrow={SETTINGS.eyebrow} title={SETTINGS.title} meta={SETTINGS.metaProdutor} />

      <Reveal>
        <Card className="flex flex-col gap-1 p-5">
          <h2 className="m-0 pb-2 text-[15px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">
            {SETTINGS.perfil}
          </h2>
          <SettingsRow label={SETTINGS.perfil} value={name} />
          <SettingsRow label={SETTINGS.email} value={email} />
          <SettingsRow label={SETTINGS.funcao} value={roleLabel} />
        </Card>
      </Reveal>

      <Reveal delay={0.05}>
        <Card className="flex flex-col gap-1 p-5">
          <h2 className="m-0 pb-2 text-[15px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">
            {SETTINGS.fazendas}
          </h2>
          {loading ? (
            <p className="m-0 py-2 text-[13.5px] text-ink-muted">Carregando fazendas…</p>
          ) : farms.length === 0 ? (
            <p className="m-0 py-2 text-[13.5px] text-ink-muted">{SETTINGS.semFazendas}</p>
          ) : (
            <div className="flex flex-col gap-1">
              {farms.map((farm) => (
                <label
                  key={farm.id}
                  className="flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 transition hover:bg-surface-subtle"
                >
                  <input
                    type="radio"
                    name="current-farm"
                    value={farm.id}
                    checked={farm.id === currentFarmId}
                    onChange={() => setCurrentFarmId(farm.id)}
                    className="size-4 accent-brand"
                  />
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold text-ink">{farm.name}</span>
                  <span className="shrink-0 text-[12px] font-semibold text-ink-muted">
                    {farm.city} · {farm.uf}
                  </span>
                  {farm.id === currentFarmId && (
                    <Icon name="check_circle" className="shrink-0 text-[18px] text-success" />
                  )}
                </label>
              ))}
            </div>
          )}
        </Card>
      </Reveal>

      {farms.length > 0 && (
        <Reveal delay={0.08}>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13.5px] font-bold text-ink">Ver cerca da fazenda</span>
              <Select
                tone="subtle"
                aria-label="Escolher fazenda para ver a cerca"
                value={geofenceFarmId ?? ''}
                onChange={(event) => setGeofenceFarmId(event.target.value)}
                className="!w-auto !min-w-[180px]"
              >
                {farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
              </Select>
            </div>
            {geofenceFarm && (
              <GeofenceEditor
                farmId={geofenceFarm.id}
                farmName={geofenceFarm.name}
                center={geofenceFarm.lat != null && geofenceFarm.lng != null ? { lat: geofenceFarm.lat, lng: geofenceFarm.lng } : null}
                polygon={geofencePolygon}
              />
            )}
          </div>
        </Reveal>
      )}

      <Reveal delay={0.1}>
        <Card className="flex flex-col gap-1 p-5">
          <h2 className="m-0 pb-2 text-[15px] font-extrabold uppercase tracking-[0.08em] text-ink-muted">
            {SETTINGS.preferencias}
          </h2>
          <div className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-b-0">
            <span className="text-[13.5px] font-semibold text-ink-muted">{SETTINGS.tema}</span>
            <ThemeToggle />
          </div>
          <SettingsRow label={SETTINGS.sincronizacao} value={SETTINGS.sincronizacaoDesc} />
          <SettingsRow label={SETTINGS.dispositivo} value={deviceId ?? '…'} />
        </Card>
      </Reveal>
    </section>
  )
}
