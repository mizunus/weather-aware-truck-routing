import type * as GeoJSON from 'geojson'
import type { Checkpoint, Heatmap, Route } from './api'

type LngLat = [number, number]

function haversineMi(a: LngLat, b: LngLat) {
  const r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r
  const dLon = (b[0] - a[0]) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2
  return 7917.6 * Math.asin(Math.sqrt(h))
}

/**
 * Split a route line at its checkpoints. Each stretch gets the worse risk of its two
 * ends — the same rule the backend uses to count "severe miles", so what you see on
 * the map is exactly what was scored.
 */
export function riskSegments(route: Route): GeoJSON.Feature<GeoJSON.LineString>[] {
  const line = route.geometry
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversineMi(line[i - 1], line[i]))
  const scale = cum[cum.length - 1] / (route.checkpoints[route.checkpoints.length - 1].mile || 1)

  const cps = route.checkpoints
  const out: GeoJSON.Feature<GeoJSON.LineString>[] = []
  let i = 0
  for (let c = 0; c < cps.length - 1; c++) {
    const from = cps[c].mile * scale
    const to = cps[c + 1].mile * scale
    const coords: LngLat[] = [pointAt(line, cum, from)]
    while (i < line.length && cum[i] <= from) i++
    while (i < line.length && cum[i] < to) coords.push(line[i++])
    coords.push(pointAt(line, cum, to))
    out.push({
      type: 'Feature',
      properties: { risk: Math.max(cps[c].risk, cps[c + 1].risk) },
      geometry: { type: 'LineString', coordinates: coords },
    })
  }
  return out
}

function pointAt(line: LngLat[], cum: number[], d: number): LngLat {
  let j = cum.findIndex((v) => v >= d)
  if (j <= 0) return j === 0 ? line[0] : line[line.length - 1]
  const t = (d - cum[j - 1]) / (cum[j] - cum[j - 1] || 1)
  return [line[j - 1][0] + (line[j][0] - line[j - 1][0]) * t, line[j - 1][1] + (line[j][1] - line[j - 1][1]) * t]
}

/** Where the truck is at a given moment, interpolated between checkpoint ETAs. */
export function positionAt(checkpoints: Checkpoint[], when: number): { lngLat: LngLat; mile: number; status: 'before' | 'enroute' | 'arrived' } {
  const first = checkpoints[0]
  const last = checkpoints[checkpoints.length - 1]
  if (when <= Date.parse(first.eta)) return { lngLat: [first.lon, first.lat], mile: 0, status: 'before' }
  if (when >= Date.parse(last.eta)) return { lngLat: [last.lon, last.lat], mile: last.mile, status: 'arrived' }
  for (let k = 1; k < checkpoints.length; k++) {
    const a = checkpoints[k - 1]
    const b = checkpoints[k]
    const ta = Date.parse(a.eta)
    const tb = Date.parse(b.eta)
    if (when <= tb) {
      const t = (when - ta) / (tb - ta || 1)
      return {
        lngLat: [a.lon + (b.lon - a.lon) * t, a.lat + (b.lat - a.lat) * t],
        mile: a.mile + (b.mile - a.mile) * t,
        status: 'enroute',
      }
    }
  }
  return { lngLat: [last.lon, last.lat], mile: last.mile, status: 'arrived' }
}

export type HeatMetric = 'risk' | 'wind' | 'rain' | 'snow'

/** Thresholds from the risk table, used to put every metric on the same 0–4 scale. */
const BANDS: Record<Exclude<HeatMetric, 'risk'>, number[]> = {
  wind: [0, 25, 35, 45, 55],
  rain: [0, 0.1, 0.25, 0.5, 1.0],
  snow: [0, 0.5, 1.0, 2.0, 3.0],
}

/** Map a raw value onto 0..1 where band edges land on 0.25 / 0.5 / 0.75 / 1. */
function severity(metric: HeatMetric, v: number | null): number {
  if (v == null) return 0
  if (metric === 'risk') return v / 4
  const b = BANDS[metric]
  // Wind's top band is "≥55"; rain/snow No Travel is strictly "> top".
  if (metric === 'wind' ? v >= b[4] : v > b[4]) return 1
  if (v === b[4]) return 0.99
  for (let k = 1; k < b.length; k++) {
    if (v < b[k]) return (k - 1 + (v - b[k - 1]) / (b[k] - b[k - 1])) / 4
  }
  return 1
}

/**
 * One feature per grid point carrying every metric × hour as properties (m_h).
 * The map then switches hour/metric by changing a paint expression — no new data upload.
 */
export function heatmapGeoJSON(hm: Heatmap): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const metrics: HeatMetric[] = ['risk', 'wind', 'rain', 'snow']
  return {
    type: 'FeatureCollection',
    features: hm.points.map((p, i) => {
      const props: Record<string, number> = {}
      for (const m of metrics) {
        const series = hm[m][i]
        for (let h = 0; h < hm.hours; h++) props[`${m}_${h}`] = Math.round(severity(m, series[h]) * 1000) / 1000
      }
      return { type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: p } }
    }),
  }
}
