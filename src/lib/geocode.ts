/**
 * geocode.ts — endereço para coordenadas no cadastro da fazenda (onboarding/S7).
 *
 * Fonte: BrasilAPI (CEP v2), gratuita, sem chave e com CORS liberado. CEP de área
 * rural frequentemente não tem coordenadas; quando faltam, o mapa continua útil
 * (abre no Brasil e a pessoa navega/desenha). Nunca bloquear o cadastro por isso.
 */

export interface CepLookup {
  cep: string
  city: string
  uf: string
  neighborhood: string | null
  street: string | null
  lat: number | null
  lng: number | null
}

export function normalizeCep(value: string): string {
  return value.replace(/\D/g, '').slice(0, 8)
}

export function formatCep(value: string): string {
  const digits = normalizeCep(value)
  if (digits.length <= 5) return digits
  return `${digits.slice(0, 5)}-${digits.slice(5)}`
}

interface BrasilApiCepResponse {
  cep?: string
  state?: string
  city?: string
  neighborhood?: string
  street?: string
  location?: {
    coordinates?: {
      latitude?: string | number
      longitude?: string | number
    }
  }
}

/** Busca o CEP na BrasilAPI. Retorna `null` quando o CEP não existe ou falha. */
export async function lookupCep(cep: string, signal?: AbortSignal): Promise<CepLookup | null> {
  const digits = normalizeCep(cep)
  if (digits.length !== 8) return null

  const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${digits}`, { signal })
  if (!res.ok) return null

  const data = (await res.json()) as BrasilApiCepResponse
  const rawLat = data.location?.coordinates?.latitude
  const rawLng = data.location?.coordinates?.longitude
  const lat = rawLat == null ? null : Number(rawLat)
  const lng = rawLng == null ? null : Number(rawLng)

  return {
    cep: formatCep(data.cep ?? digits),
    city: data.city ?? '',
    uf: (data.state ?? '').toUpperCase().slice(0, 2),
    neighborhood: data.neighborhood?.trim() || null,
    street: data.street?.trim() || null,
    lat: lat != null && Number.isFinite(lat) ? lat : null,
    lng: lng != null && Number.isFinite(lng) ? lng : null,
  }
}
