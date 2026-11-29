/**
 * GeofenceEditor.tsx — editor da cerca operacional da fazenda (S7).
 *
 * Leaflet com imagem de satélite (Esri World Imagery — sem chave; os tiles CARTO
 * passaram a exigir api key). O mapa é atrelado à fazenda selecionada: centraliza
 * nela, carrega o polígono vigente e reage à troca de fazenda. O usuário desenha
 * a cerca clicando no mapa; "fora da cerca" é um fato (OUTSIDE_FENCE), nunca
 * fraude automática.
 */

import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

import { apiClient, isApiError } from '../../lib/api'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'

interface LatLng {
  lat: number
  lng: number
}

interface GeofenceEditorProps {
  farmId: string
  farmName?: string
  center: { lat: number; lng: number } | null
  polygon: LatLng[] | null
  onSaved?: (points: number) => void
  /** Altura do mapa — telas de onboarding usam um mapa mais alto (mobile-first). */
  heightClass?: string
  /** Esconde o cabeçalho interno: a página que embute assume o título e a instrução. */
  compact?: boolean
}

// Imagem de satélite pública e sem chave — adequada ao contexto rural (terras, lavouras).
const TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const TILE_ATTRIBUTION = '&copy; Esri, Maxar, Earthstar Geographics'

export function GeofenceEditor({
  farmId,
  farmName,
  center,
  polygon,
  onSaved,
  heightClass = 'h-[420px] sm:h-[480px]',
  compact = false,
}: GeofenceEditorProps) {
  const mapRef = useRef<HTMLDivElement>(null)
  const leafletRef = useRef<L.Map | null>(null)
  const tileRef = useRef<L.TileLayer | null>(null)
  const polygonRef = useRef<L.Polygon | null>(null)
  const markersRef = useRef<L.Layer[]>([])
  const [points, setPoints] = useState<LatLng[]>(polygon ?? [])
  const pointsRef = useRef<LatLng[]>(points)
  pointsRef.current = points
  const [saving, setSaving] = useState(false)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // Inicializa o mapa uma única vez (proteção contra StrictMode / re-mount).
  useEffect(() => {
    if (!mapRef.current || leafletRef.current) return
    const map = L.map(mapRef.current).setView(center ? [center.lat, center.lng] : [-15.78, -47.92], 13)
    leafletRef.current = map

    const layer = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION })
    tileRef.current = layer
    layer.addTo(map)

    // O desenho não depende da fazenda ter coordenadas salvas: o clique sempre
    // marca um vértice onde a pessoa apontou no mapa.
    map.on('click', (e: L.LeafletMouseEvent) => {
      const next = [...pointsRef.current, { lat: e.latlng.lat, lng: e.latlng.lng }]
      pointsRef.current = next
      setPoints(next)
    })

    return () => {
      map.remove()
      leafletRef.current = null
      tileRef.current = null
      polygonRef.current = null
      markersRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Recentra e ajusta o zoom quando a fazenda (center) muda.
  useEffect(() => {
    const map = leafletRef.current
    if (!map) return
    if (center) map.setView([center.lat, center.lng], Math.max(map.getZoom(), 13))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, center?.lat, center?.lng])

  // Troca de fazenda: descarta o desenho da fazenda anterior e recarrega a cerca vigente dela.
  useEffect(() => {
    const next = polygon ?? []
    pointsRef.current = next
    setPoints(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId])

  // Redesenha o polígono + marcadores sempre que os pontos mudam.
  useEffect(() => {
    const map = leafletRef.current
    if (!map) return
    polygonRef.current?.remove()
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []

    if (points.length >= 3) {
      polygonRef.current = L.polygon(points, { color: '#d4032f', weight: 2, fillColor: '#d4032f', fillOpacity: 0.18 }).addTo(map)
      map.fitBounds(L.latLngBounds(points), { padding: [48, 48] })
    }
    markersRef.current = points.map((p) => L.circleMarker([p.lat, p.lng], { radius: 7, color: '#d4032f', weight: 2, fillColor: '#d4032f', fillOpacity: 1 }).addTo(map))
  }, [points])

  async function save() {
    if (points.length < 3) {
      setError('A cerca precisa de ao menos 3 vértices.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await apiClient.geofence.save(farmId, { polygon: points, origin: 'MANUAL' })
      setSaved(true)
      onSaved?.(res.points)
      window.setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Falha ao salvar a cerca.')
    } finally {
      setSaving(false)
    }
  }

  function undo() {
    const next = pointsRef.current.slice(0, -1)
    pointsRef.current = next
    setPoints(next)
  }

  function clear() {
    pointsRef.current = []
    setPoints([])
  }

  /** Centraliza o mapa na posição atual do aparelho (campo) sem marcar vértice. */
  function locate() {
    const map = leafletRef.current
    if (!map) return
    if (!('geolocation' in navigator)) {
      setError('Este navegador não expõe a localização do aparelho.')
      return
    }
    setLocating(true)
    setError(null)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        map.setView([position.coords.latitude, position.coords.longitude], Math.max(map.getZoom(), 15))
        setLocating(false)
      },
      () => {
        setError('Não foi possível acessar a sua localização. Verifique a permissão do navegador.')
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 8_000 },
    )
  }

  return (
    <Card className={compact ? 'p-3 sm:p-4' : 'p-4 sm:p-5'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {!compact && (
          <div className="min-w-0">
            <h3 className="m-0 text-[15px] font-extrabold text-ink">Cerca operacional</h3>
            <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-ink-muted">
              {farmName ? `Fazenda ${farmName} · ` : ''}
              {center
                ? 'toque no mapa para marcar os vértices da área de operação.'
                : 'esta fazenda ainda não tem coordenadas. Desenhe a partir do ponto central da região.'}
            </p>
          </div>
        )}
        <div className={`flex flex-wrap items-center gap-2 ${compact ? 'w-full' : ''}`}>
          <span aria-live="polite" className="mr-auto rounded-full bg-surface-subtle px-3 py-1.5 text-[12.5px] font-bold text-ink-muted">
            {points.length} {points.length === 1 ? 'vértice' : 'vértices'}
          </span>
          <Button type="button" variant="ghost" size="sm" disabled={locating} onClick={locate}>
            {locating ? 'Localizando…' : 'Minha localização'}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={points.length === 0} onClick={undo}>
            Desfazer
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={points.length === 0} onClick={clear}>
            Limpar
          </Button>
          <Button type="button" size="sm" disabled={saving || points.length < 3} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar cerca'}
          </Button>
        </div>
      </div>

      <div
        ref={mapRef}
        className={`relative isolate z-0 mt-3 w-full overflow-hidden rounded-[14px] border border-line bg-surface-subtle ${heightClass}`}
        aria-label={`Mapa da cerca da fazenda ${farmName ?? ''}`}
      />

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-[12px] text-ink-muted">
          Polígono fechado com ao menos 3 vértices. A cerca vigente aparece em vermelho.
        </p>
        {error && (
          <p role="alert" className="m-0 text-[13px] font-semibold text-danger-dark">
            {error}
          </p>
        )}
        {saved && <p className="m-0 text-[13px] font-semibold text-success-dark">Cerca salva como nova versão.</p>}
      </div>
    </Card>
  )
}
