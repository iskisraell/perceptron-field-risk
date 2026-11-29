/**
 * geofence-panel.tsx — prévia somente-leitura da cerca operacional (Dashboard).
 *
 * Mesmo padrão visual de `GeofenceEditor.tsx` (Leaflet + satélite Esri, sem
 * chave), mas sem clique/edição. Só lê `apiClient.geofence.get`.
 */
import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { apiClient } from '../../lib/api'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'

interface LatLng {
  lat: number
  lng: number
}

const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const TILE_ATTRIBUTION = '&copy; Esri, Maxar, Earthstar Geographics'

/**
 * Os vértices são salvos na ordem em que foram clicados, não na ordem do
 * contorno — ligados na ordem bruta, o polígono cruza no meio ("cerca torta").
 * Aqui, só para a prévia, reordenamos por ângulo ao redor do centro para
 * desenhar um contorno simples (sem cruzamento). Não altera o dado salvo.
 */
function orderByAngleAroundCentroid(points: LatLng[]): LatLng[] {
  const centerLat = points.reduce((acc, p) => acc + p.lat, 0) / points.length
  const centerLng = points.reduce((acc, p) => acc + p.lng, 0) / points.length
  return [...points].sort(
    (a, b) => Math.atan2(a.lat - centerLat, a.lng - centerLng) - Math.atan2(b.lat - centerLat, b.lng - centerLng),
  )
}

export function GeofencePanel({
  farmId,
  farmName,
  hasOutsideFenceAlert = false,
}: {
  farmId: string | null
  farmName?: string
  /** Fato já existente: há alerta `GEOFENCE` aberto (algum equipamento fora da cerca). */
  hasOutsideFenceAlert?: boolean
}) {
  const mapRef = useRef<HTMLDivElement>(null)
  const leafletRef = useRef<L.Map | null>(null)
  const expandedMapRef = useRef<HTMLDivElement>(null)
  const expandedLeafletRef = useRef<L.Map | null>(null)
  const [polygon, setPolygon] = useState<LatLng[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!farmId) {
      setPolygon(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void apiClient.geofence
      .get(farmId)
      .then((res) => {
        if (cancelled) return
        const poly = res.active?.polygon
        setPolygon(Array.isArray(poly) ? (poly as LatLng[]) : null)
      })
      .catch(() => {
        if (!cancelled) setPolygon(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [farmId])

  useEffect(() => {
    if (!mapRef.current || polygon == null || polygon.length < 3) return
    const map = L.map(mapRef.current, { zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false })
    leafletRef.current = map
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map)
    const ordered = orderByAngleAroundCentroid(polygon)
    L.polygon(ordered, { color: '#d4032f', weight: 2, fillColor: '#d4032f', fillOpacity: 0.2 }).addTo(map)
    map.fitBounds(L.latLngBounds(ordered), { padding: [24, 24] })
    return () => {
      map.remove()
      leafletRef.current = null
    }
  }, [polygon])

  // Mapa ampliado (modal): mesma cerca, com zoom e arraste liberados.
  useEffect(() => {
    if (!expanded || !expandedMapRef.current || polygon == null || polygon.length < 3) return
    const map = L.map(expandedMapRef.current)
    expandedLeafletRef.current = map
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map)
    const ordered = orderByAngleAroundCentroid(polygon)
    L.polygon(ordered, { color: '#d4032f', weight: 2, fillColor: '#d4032f', fillOpacity: 0.2 }).addTo(map)
    map.fitBounds(L.latLngBounds(ordered), { padding: [32, 32] })
    return () => {
      map.remove()
      expandedLeafletRef.current = null
    }
  }, [expanded, polygon])

  useEffect(() => {
    if (!expanded) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded])

  const hasFence = polygon != null && polygon.length >= 3
  const safe = hasFence && !hasOutsideFenceAlert

  return (
    <Card className="min-w-0 overflow-hidden p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-brand">Cerca operacional</p>
          <h2 className="m-0 mt-1.5 text-[19px] font-extrabold tracking-tight text-ink">{farmName ?? 'Área da fazenda'}</h2>
        </div>
        <Chip tone={loading ? 'neutral' : !hasFence ? 'amber' : safe ? 'green' : 'red'} className="shrink-0">
          <Icon name="fence" className="text-[13px]" />
          {loading ? '…' : !hasFence ? 'Não definida' : safe ? 'Ativa e segura' : 'Equipamento fora'}
        </Chip>
      </div>

      {!farmId ? null : hasFence ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="group relative isolate z-0 mt-4 block w-full cursor-zoom-in overflow-hidden rounded-[12px] border border-line bg-surface-subtle"
          aria-label={`Ampliar mapa da cerca de ${farmName ?? 'fazenda'}`}
        >
          <div ref={mapRef} className="h-[210px] w-full" />
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/20 group-hover:opacity-100">
            <span className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-[11px] font-bold text-ink shadow">
              <Icon name="zoom_in" className="text-[15px]" />
              Ampliar
            </span>
          </span>
        </button>
      ) : (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-[12px] border border-dashed border-line-strong bg-surface-subtle px-4 py-4">
          <span className="text-[12.5px] font-semibold text-ink-muted">Sem área desenhada ainda.</span>
          <Button to="/settings" variant="outline" size="sm" className="shrink-0">Definir cerca</Button>
        </div>
      )}

      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setExpanded(false)}
        >
          <Card
            className="flex w-full max-w-3xl flex-col gap-3 p-4 sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="geofence-expanded-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="geofence-expanded-title" className="m-0 text-[15px] font-extrabold text-ink">
                Cerca de {farmName ?? 'fazenda'}
              </h2>
              <Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(false)}>
                <Icon name="close" className="text-[16px]" />
              </Button>
            </div>
            <div ref={expandedMapRef} className="h-[60vh] w-full overflow-hidden rounded-[12px] border border-line bg-surface-subtle" />
          </Card>
        </div>
      )}
    </Card>
  )
}
