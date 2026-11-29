/**
 * use-fleet-telemetry.ts — telemetria real (Oracle) por equipamento.
 *
 * Cada equipamento é lido via `apiClient.equipment.telemetry`, que só devolve
 * `available: true` quando existe crosswalk confirmado (server/src/telemetry).
 * O hook só transporta o que o backend já decidiu — não infere vínculo nem
 * classifica risco a partir do dado bruto. O resultado alimenta os painéis já
 * existentes (RiskFactorsPanel, MaintenancePanel) como um fato a mais.
 */
import { useEffect, useState } from 'react'
import { apiClient, type Equipment } from '../../lib/api'

export interface EquipmentTelemetryFact {
  equipmentId: string
  km: number
  hours: number
  speedAlertCount: number
  harshEventCount: number
}

export interface FleetTelemetryState {
  byEquipment: Record<string, EquipmentTelemetryFact>
  totalKm: number
  sampleSize: number
  loading: boolean
}

const EMPTY: FleetTelemetryState = { byEquipment: {}, totalKm: 0, sampleSize: 0, loading: true }

export function useFleetTelemetry(equipment: Equipment[], ready: boolean): FleetTelemetryState {
  const [state, setState] = useState<FleetTelemetryState>(EMPTY)

  useEffect(() => {
    if (!ready) return
    if (equipment.length === 0) {
      setState({ byEquipment: {}, totalKm: 0, sampleSize: 0, loading: false })
      return
    }

    let cancelled = false
    void (async () => {
      const results = await Promise.allSettled(equipment.map((item) => apiClient.equipment.telemetry(item.id)))
      if (cancelled) return

      const byEquipment: Record<string, EquipmentTelemetryFact> = {}
      let totalKm = 0
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled' || !result.value.available) return
        const { aggregate } = result.value
        const km = aggregate.distanceKm ?? 0
        const fact: EquipmentTelemetryFact = {
          equipmentId: equipment[index].id,
          km,
          hours: (aggregate.durationMinutes ?? 0) / 60,
          speedAlertCount: aggregate.speedAlertCount ?? 0,
          harshEventCount: aggregate.harshEventCount ?? 0,
        }
        byEquipment[fact.equipmentId] = fact
        totalKm += km
      })

      setState({ byEquipment, totalKm, sampleSize: Object.keys(byEquipment).length, loading: false })
    })()

    return () => {
      cancelled = true
    }
  }, [equipment, ready])

  return state
}
