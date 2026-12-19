import type * as GeoJSON from 'geojson'
import * as maplibregl from 'maplibre-gl'
import type { ExpressionSpecification, GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Checkpoint, PlanResponse } from '../lib/api'
import { formatTime, RISK_COLORS, ROUTE_LETTERS } from '../lib/format'
import { riskSegments, type HeatMetric } from '../lib/geo'

// MapLibre locates its worker relative to its own module, which Vite's bundling moves.
maplibregl.setWorkerUrl(workerUrl)

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

const riskColorExpr: ExpressionSpecification = [
  'match', ['get', 'risk'],
  0, RISK_COLORS[0], 1, RISK_COLORS[1], 2, RISK_COLORS[2], 3, RISK_COLORS[3], RISK_COLORS[4],
]

interface Props {
  plan: PlanResponse | null
  selected: number
  onSelectRoute: (id: number) => void
  focusedCheckpoint: number | null
  heatmap: GeoJSON.FeatureCollection | null
  heatSpacingMi: number
  metric: HeatMetric
  hour: number
  showHeatmap: boolean
  truck: { lngLat: [number, number]; label: string } | null
}

export function MapView(props: Props) {
  const { plan, selected, onSelectRoute, focusedCheckpoint, heatmap, heatSpacingMi, metric, hour, showHeatmap, truck } = props
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const [ready, setReady] = useState(false)
  const popup = useRef(new maplibregl.Popup({ closeButton: false, offset: 10, maxWidth: '260px' }))
  const truckMarker = useRef<maplibregl.Marker | null>(null)
  const endMarkers = useRef<maplibregl.Marker[]>([])
  const selectRef = useRef(onSelectRoute)
  useEffect(() => {
    selectRef.current = onSelectRoute
  }, [onSelectRoute])

  // ---- one-time map setup
  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current!,
      style: STYLE_URL,
      center: [-98.5, 39.5],
      zoom: 3.6,
      attributionControl: { compact: true },
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    map.on('load', () => {
      const firstLabel = map.getStyle().layers.find((l) => l.type === 'symbol')?.id

      map.addSource('heat', { type: 'geojson', data: EMPTY })
      // Weather field: one heavily blurred circle per grid point, coloured on the same 0–4
      // scale as checkpoints. Unlike MapLibre's additive `heatmap` layer, overlapping points
      // don't sum up, so two "Low" neighbours never render as "Moderate".
      map.addLayer(
        {
          id: 'heat',
          type: 'circle',
          source: 'heat',
          paint: {
            'circle-blur': 1,
            'circle-pitch-alignment': 'map',
            'circle-color-transition': { duration: 0 },
            'circle-opacity-transition': { duration: 0 },
          },
        },
        firstLabel,
      )

      map.addSource('routes', { type: 'geojson', data: EMPTY })
      map.addSource('segments', { type: 'geojson', data: EMPTY })
      map.addSource('checkpoints', { type: 'geojson', data: EMPTY })

      map.addLayer({
        id: 'alt-routes',
        type: 'line',
        source: 'routes',
        filter: ['!=', ['get', 'selected'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#7b8794', 'line-width': 5, 'line-opacity': 0.55 },
      })
      map.addLayer({
        id: 'alt-routes-hit',
        type: 'line',
        source: 'routes',
        filter: ['!=', ['get', 'selected'], true],
        paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0 },
      })
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'selected'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#1f2933', 'line-width': 10 },
      })
      map.addLayer({
        id: 'route-risk',
        type: 'line',
        source: 'segments',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': riskColorExpr, 'line-width': 6 },
      })
      map.addLayer({
        id: 'route-labels',
        type: 'symbol',
        source: 'routes',
        layout: {
          'symbol-placement': 'line-center',
          'text-field': ['get', 'letter'],
          'text-size': 13,
          'text-font': ['Noto Sans Bold'],
        },
        paint: { 'text-color': '#fff', 'text-halo-color': '#1f2933', 'text-halo-width': 6 },
      })
      map.addLayer({
        id: 'checkpoints',
        type: 'circle',
        source: 'checkpoints',
        paint: {
          'circle-color': riskColorExpr,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['>', ['get', 'risk'], 0], 5, 3.5], 9, 8],
          'circle-stroke-color': ['case', ['boolean', ['get', 'focused'], false], '#1f2933', '#fff'],
          'circle-stroke-width': ['case', ['boolean', ['get', 'focused'], false], 3, 1.5],
        },
      })

      map.on('click', 'alt-routes-hit', (e) => {
        const id = e.features?.[0]?.properties?.id
        if (id != null) selectRef.current(Number(id))
      })
      for (const layer of ['alt-routes-hit', 'checkpoints']) {
        map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'))
        map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''))
      }
      const showCheckpoint = (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0]
        if (!f) return
        const cp = JSON.parse(f.properties.data) as Checkpoint
        popup.current.setLngLat([cp.lon, cp.lat]).setHTML(checkpointHTML(cp)).addTo(map)
      }
      map.on('mousemove', 'checkpoints', showCheckpoint)
      map.on('click', 'checkpoints', showCheckpoint)
      map.on('mouseleave', 'checkpoints', () => popup.current.remove())

      setReady(true)
    })
    return () => map.remove()
  }, [])

  // ---- routes: redraw when plan or selection changes
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const routes = plan?.routes ?? []
    const sel = routes.find((r) => r.id === selected)

    ;(map.getSource('routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      // Selected route last so it draws on top within the same layer.
      features: [...routes.filter((r) => r.id !== selected), ...(sel ? [sel] : [])]
        .map((r) => ({
          type: 'Feature',
          properties: { id: r.id, selected: r.id === selected, letter: ROUTE_LETTERS[r.id] },
          geometry: { type: 'LineString', coordinates: r.geometry },
        })),
    })
    ;(map.getSource('segments') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: sel ? riskSegments(sel) : [],
    })
  }, [ready, plan, selected])

  // ---- checkpoints (also carries focus highlight)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const sel = plan?.routes.find((r) => r.id === selected)
    ;(map.getSource('checkpoints') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: (sel?.checkpoints ?? []).map((cp, i) => ({
        type: 'Feature',
        properties: { risk: cp.risk, focused: i === focusedCheckpoint, data: JSON.stringify(cp) },
        geometry: { type: 'Point', coordinates: [cp.lon, cp.lat] },
      })),
    })
    if (sel && focusedCheckpoint != null) {
      const cp = sel.checkpoints[focusedCheckpoint]
      map.easeTo({ center: [cp.lon, cp.lat], zoom: Math.max(map.getZoom(), 7), duration: 600 })
      popup.current.setLngLat([cp.lon, cp.lat]).setHTML(checkpointHTML(cp)).addTo(map)
    }
  }, [ready, plan, selected, focusedCheckpoint])

  // ---- fit to a new plan + origin/destination pins
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    endMarkers.current.forEach((m) => m.remove())
    endMarkers.current = []
    popup.current.remove()
    if (!plan) return
    const [w, s, e, n] = plan.bounds
    const pad = window.innerWidth < 800 ? 40 : { top: 60, bottom: 140, left: 60, right: 60 }
    map.fitBounds([[w, s], [e, n]], { padding: pad, duration: 900 })
    const first = plan.routes[0].checkpoints
    const ends: [string, Checkpoint][] = [['origin', first[0]], ['destination', first[first.length - 1]]]
    for (const [kind, cp] of ends) {
      const el = document.createElement('div')
      el.className = `map-pin pin-${kind}`
      endMarkers.current.push(new maplibregl.Marker({ element: el }).setLngLat([cp.lon, cp.lat]).addTo(map))
    }
  }, [ready, plan])

  // ---- heatmap data (only when a new grid arrives)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    ;(map.getSource('heat') as GeoJSONSource).setData(heatmap ?? EMPTY)
  }, [ready, heatmap])

  // Radius tracks the grid spacing at every zoom so neighbouring points blend into one field.
  const radiusExpr = useMemo<ExpressionSpecification>(() => {
    const metersPerPx = (z: number) => (156543 * Math.cos((38 * Math.PI) / 180)) / 2 ** z
    const px = (z: number) => (heatSpacingMi * 1609 * 2.1) / metersPerPx(z)
    return ['interpolate', ['exponential', 2], ['zoom'], 2, px(2), 12, px(12)]
  }, [heatSpacingMi])

  // ---- slider / metric: a paint-expression swap, no data upload → smooth scrubbing
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const value: ExpressionSpecification = ['get', `${metric}_${hour}`]
    map.setPaintProperty('heat', 'circle-color', [
      'interpolate', ['linear'], value,
      0, RISK_COLORS[0], 0.25, RISK_COLORS[1], 0.5, RISK_COLORS[2], 0.75, RISK_COLORS[3], 1, RISK_COLORS[4],
    ])
    map.setPaintProperty('heat', 'circle-opacity', ['interpolate', ['linear'], value, 0, 0.14, 0.25, 0.32, 1, 0.5])
    map.setPaintProperty('heat', 'circle-radius', radiusExpr)
    map.setLayoutProperty('heat', 'visibility', showHeatmap ? 'visible' : 'none')
  }, [ready, metric, hour, showHeatmap, radiusExpr])

  // ---- truck position for the slider's hour
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (!truck) {
      truckMarker.current?.remove()
      truckMarker.current = null
      return
    }
    if (!truckMarker.current) {
      const el = document.createElement('div')
      el.className = 'truck-marker'
      el.innerHTML = '<span>🚚</span><em></em>'
      truckMarker.current = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(truck.lngLat).addTo(map)
    }
    truckMarker.current.setLngLat(truck.lngLat)
    truckMarker.current.getElement().querySelector('em')!.textContent = truck.label
  }, [ready, truck])

  return <div ref={container} className="map" />
}

function checkpointHTML(cp: Checkpoint) {
  const why = cp.driver === 'none' ? '' : ` <small>(${cp.driver})</small>`
  return `
    <div class="cp-popup">
      <div class="cp-popup-head" style="--c:${RISK_COLORS[cp.risk]}">
        <span>${cp.risk_label}${why}</span><span>mile ${Math.round(cp.mile)}</span>
      </div>
      <div class="cp-popup-eta">ETA ${formatTime(cp.eta)}</div>
      <table>
        <tr><td>Wind</td><td>${cp.wind_mph.toFixed(0)} mph <small>gusts ${cp.gust_mph.toFixed(0)}</small></td></tr>
        <tr><td>Rain</td><td>${cp.rain_in_hr.toFixed(2)} in/hr</td></tr>
        <tr><td>Snow</td><td>${cp.snow_in_hr.toFixed(2)} in/hr</td></tr>
        ${cp.temp_f != null ? `<tr><td>Temp</td><td>${cp.temp_f.toFixed(0)}°F</td></tr>` : ''}
      </table>
    </div>`
}
