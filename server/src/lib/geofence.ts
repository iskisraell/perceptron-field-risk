/**
 * geofence.ts — utilidades de geofence (S7).
 *
 * O polígono da cerca é versionado por fazenda; o servidor avalia cada ponto
 * (GPS de inspeção/telemetria) contra a cerca vigente. "Fora da cerca" é um
 * fato (`OUTSIDE_FENCE`) para alerta, nunca fraude automática (ADR-0004).
 */

export interface LatLngPoint {
  lat: number
  lng: number
}

/**
 * Ray casting (algoritmo do ponto no polígono). Assume o polígono fechado;
 * a aresta implícita do último para o primeiro está coberta pelo loop.
 */
export function pointInPolygon(point: LatLngPoint, polygon: LatLngPoint[]): boolean {
  if (polygon.length < 3) return false
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng
    const yi = polygon[i].lat
    const xj = polygon[j].lng
    const yj = polygon[j].lat
    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

/** Normaliza um polígono vindo do payload (pode ter `lat/lng` ou `latitude/longitude`). */
export function normalizePolygon(raw: unknown): LatLngPoint[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((p) => {
      const entry = p as Record<string, unknown>
      const lat = Number(entry.lat ?? entry.latitude)
      const lng = Number(entry.lng ?? entry.longitude ?? entry.lon)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
      return { lat, lng }
    })
    .filter((p): p is LatLngPoint => p !== null)
}
