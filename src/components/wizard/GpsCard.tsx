/**
 * GpsCard.tsx — captura de localização (spec UX §2.1) com degradação honesta.
 *
 * - Tenta `navigator.geolocation.getCurrentPosition`.
 * - Se falhar → fallback manual (lat/lng) ou "Continuar sem GPS" (aviso explícito).
 * - Nunca bloqueia o trabalho de campo; a consequência de anti-fraude é o backend.
 */

import { useState } from 'react'
import type { GpsPoint } from '../../lib/api'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { FieldLabel, Input } from '../ui/Input'

interface Props {
  gps: GpsPoint | null
  warning: 'IMPRECISE' | 'NO_SIGNAL' | null
  onCapture: (gps: GpsPoint) => void
  onManual: (gps: GpsPoint) => void
  onSkip: () => void
}

export function GpsCard({ gps, warning, onCapture, onManual, onSkip }: Props) {
  const [manualMode, setManualMode] = useState(false)
  const [latStr, setLatStr] = useState('')
  const [lngStr, setLngStr] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleObtain() {
    setError(null)
    setBusy(true)
    if (!navigator.geolocation) {
      setBusy(false)
      setManualMode(true)
      setError('A localização automática não está disponível neste aparelho.')
      return
    }
    try {
      const point = await requestGeolocation()
      onCapture(point)
      setManualMode(false)
    } catch {
      setManualMode(true)
      setError('Não foi possível obter a localização automática. Informe manualmente ou continue sem GPS.')
    } finally {
      setBusy(false)
    }
  }

  function handleManualSubmit() {
    const lat = Number.parseFloat(latStr.replace(',', '.'))
    const lng = Number.parseFloat(lngStr.replace(',', '.'))
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setError('Coordenadas inválidas. Use valores de latitude (-90 a 90) e longitude (-180 a 180).')
      return
    }
    onManual({ lat, lng, accuracyM: 0 })
    setError(null)
    setManualMode(false)
  }

  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <span className="text-[13px] font-bold uppercase tracking-[0.08em] text-ink-muted">Localização</span>

      {gps ? (
        <p className="m-0 text-[15px] text-ink">
          Latitude {gps.lat.toFixed(5)} · Longitude {gps.lng.toFixed(5)} · Precisão {gps.accuracyM} m
        </p>
      ) : (
        <p className="m-0 text-[15px] text-ink">
          {warning === 'NO_SIGNAL' ? 'Sem sinal de GPS registrado.' : 'Nenhuma localização registrada.'}
        </p>
      )}

      {!manualMode && (
        <Button variant="ghost" className="self-start" onClick={() => void handleObtain()} disabled={busy}>
          {busy ? 'Obtendo localização…' : gps ? 'Atualizar localização' : 'Obter localização'}
        </Button>
      )}

      {manualMode && (
        <div className="flex flex-col gap-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <FieldLabel label="Latitude">
              <Input
                inputMode="decimal"
                placeholder="-23.55000"
                value={latStr}
                onChange={(e) => setLatStr(e.target.value)}
              />
            </FieldLabel>
            <FieldLabel label="Longitude">
              <Input
                inputMode="decimal"
                placeholder="-46.63300"
                value={lngStr}
                onChange={(e) => setLngStr(e.target.value)}
              />
            </FieldLabel>
          </div>
          <Button onClick={handleManualSubmit}>Usar estas coordenadas</Button>
        </div>
      )}

      {!gps && (
        <button
          type="button"
          className="min-h-10 cursor-pointer self-start bg-transparent p-0 text-sm font-bold text-brand"
          onClick={onSkip}
        >
          Continuar sem GPS
        </button>
      )}

      {error && <p className="m-0 text-[13.5px] text-danger">{error}</p>}
    </Card>
  )
}

function requestGeolocation(): Promise<GpsPoint> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: Math.round(pos.coords.accuracy),
        }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
  })
}
