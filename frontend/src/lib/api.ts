const API_BASE = (import.meta.env.VITE_API_BASE ?? '/api').replace(/\/$/, '')

export interface Place {
  label: string
  name?: string
  context?: string
  lon: number
  lat: number
}

export type RiskLevel = 0 | 1 | 2 | 3 | 4

export interface Checkpoint {
  mile: number
  lon: number
  lat: number
  eta: string
  risk: RiskLevel
  risk_label: string
  driver: 'wind' | 'rain' | 'snow' | 'none'
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
  temp_f: number | null
}

export interface RouteSummary {
  miles_by_level: Record<string, number>
  severe_mi: number
  high_mi: number
  no_travel_mi: number
  avg_risk: number
  max_risk: string
}

export interface Route {
  id: number
  rank: number
  via: string
  geometry: [number, number][]
  distance_mi: number
  duration_s: number
  arrival: string
  summary: RouteSummary
  checkpoints: Checkpoint[]
}

export interface PlanResponse {
  trip_id: string
  departure: string
  routes: Route[]
  recommended: number
  reason: string
  bounds: [number, number, number, number]
}

export interface PlanRequest {
  origin: Place
  destination: Place
  departure: string
  load_lb: number
  interval_mi: 10 | 25 | 50
}

export type Series = (number | null)[][]

export interface Heatmap {
  start: string
  hours: number
  points: [number, number][]
  wind: Series
  rain: Series
  snow: Series
  risk: Series
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, init)
  } catch {
    throw new Error('Can’t reach the server. Check your connection and try again.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(errorMessage(body) ?? `Request failed (${res.status})`)
  return body as T
}

/** Flatten DRF validation errors into one readable line. */
function errorMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const b = body as Record<string, unknown>
  if (typeof b.detail === 'string') return b.detail
  const first = Object.values(b).flat()[0]
  if (typeof first === 'string') return first
  if (first && typeof first === 'object') return errorMessage(first)
  return undefined
}

export const api = {
  geocode: (q: string, signal?: AbortSignal) =>
    request<{ results: Place[] }>(`/geocode?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.results),
  plan: (body: PlanRequest) =>
    request<PlanResponse>('/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  heatmap: (tripId: string) => request<Heatmap>(`/heatmap/${tripId}`),
}
