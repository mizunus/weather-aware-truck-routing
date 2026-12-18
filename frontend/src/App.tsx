import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckpointList } from './components/CheckpointList'
import { ForecastBar } from './components/ForecastBar'
import { MapView } from './components/MapView'
import { RouteList } from './components/RouteList'
import { TripForm } from './components/TripForm'
import { api, type Heatmap, type PlanRequest, type PlanResponse } from './lib/api'
import { formatMiles, ROUTE_LETTERS } from './lib/format'
import { heatmapGeoJSON, positionAt, type HeatMetric } from './lib/geo'

const STAGES = ['Finding route options…', 'Placing checkpoints and ETAs…', 'Checking forecast at each checkpoint…', 'Scoring risk…']

export default function App() {
  const [plan, setPlan] = useState<PlanResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [stage, setStage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState(0)
  const [focused, setFocused] = useState<number | null>(null)

  const [heat, setHeat] = useState<Heatmap | null>(null)
  const [heatLoading, setHeatLoading] = useState(false)
  const [metric, setMetric] = useState<HeatMetric>('risk')
  const [hour, setHour] = useState(0)
  const [showHeat, setShowHeat] = useState(true)
  const [playing, setPlaying] = useState(false)

  // Progress copy so the 5–15 s wait (mostly the public routing server) feels purposeful.
  useEffect(() => {
    if (!loading) return
    setStage(0)
    const t = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 3500)
    return () => clearInterval(t)
  }, [loading])

  const submit = async (req: PlanRequest) => {
    setLoading(true)
    setError(null)
    setPlaying(false)
    try {
      const result = await api.plan(req)
      setPlan(result)
      setSelected(result.recommended)
      setFocused(null)
      setHour(0)
      setHeat(null)
      setHeatLoading(true)
      api
        .heatmap(result.trip_id)
        .then(setHeat)
        .catch((e: Error) => setError(`Heatmap unavailable: ${e.message}`))
        .finally(() => setHeatLoading(false))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  const heatGeo = useMemo(() => (heat ? heatmapGeoJSON(heat) : null), [heat])
  const heatSpacing = useMemo(() => gridSpacingMi(heat), [heat])
  const route = plan?.routes.find((r) => r.id === selected)
  const heatStart = useMemo(() => new Date(heat?.start ?? plan?.departure ?? Date.now()), [heat, plan])

  const truck = useMemo(() => {
    if (!route || !heat || !showHeat) return null
    const pos = positionAt(route.checkpoints, heatStart.getTime() + hour * 3600_000)
    const label = pos.status === 'before' ? 'Not departed' : pos.status === 'arrived' ? 'Arrived' : `mi ${Math.round(pos.mile)}`
    return { lngLat: pos.lngLat, label, mile: pos.mile, status: pos.status }
  }, [route, heat, showHeat, heatStart, hour])

  const truckNote = truck
    ? truck.status === 'arrived'
      ? `Truck has arrived (${formatMiles(truck.mile)})`
      : truck.status === 'before'
        ? 'Truck has not departed yet'
        : `Truck at mile ${Math.round(truck.mile)} on Route ${ROUTE_LETTERS[selected]}`
    : null

  const selectRoute = useCallback((id: number) => {
    setSelected(id)
    setFocused(null)
  }, [])

  return (
    <div className="app">
      <aside className="panel">
        <header className="brand">
          <div className="logo" aria-hidden>
            <img src="/favicon.svg" alt="" />
          </div>
          <div>
            <h1>SafeHaul</h1>
            <p>Weather-aware truck routing</p>
          </div>
        </header>

        <TripForm loading={loading} onSubmit={submit} />

        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError(null)} aria-label="Dismiss">×</button>
          </div>
        )}

        {loading && (
          <div className="progress" aria-live="polite">
            {STAGES.map((s, i) => (
              <div key={s} className={i < stage ? 'done' : i === stage ? 'current' : ''}>
                <span className="tick">{i < stage ? '✓' : i === stage ? <span className="spinner small" /> : '○'}</span>
                {s}
              </div>
            ))}
          </div>
        )}

        {plan && !loading && (
          <>
            <RouteList plan={plan} selected={selected} onSelect={selectRoute} />
            {route && <CheckpointList key={route.id} checkpoints={route.checkpoints} focused={focused} onFocus={setFocused} />}
          </>
        )}

        {!plan && !loading && (
          <section className="how">
            <h3>How it works</h3>
            <ol>
              <li>We find 3 route options for your trip.</li>
              <li>At every checkpoint we look up the forecast for the hour <em>your truck will be there</em>.</li>
              <li>Wind, rain and snow are rated from Low to No Travel. Heavy loads get stricter wind limits.</li>
              <li>The route with the fewest severe, then high-risk miles wins. Ties go to the fastest.</li>
            </ol>
          </section>
        )}

        <footer className="credits">
          Routing © OSRM/OpenStreetMap · Weather © Open-Meteo · Times shown in your local time zone
        </footer>
      </aside>

      <main className="map-area">
        <MapView
          plan={plan}
          selected={selected}
          onSelectRoute={selectRoute}
          focusedCheckpoint={focused}
          heatmap={heatGeo}
          heatSpacingMi={heatSpacing}
          metric={metric}
          hour={hour}
          showHeatmap={showHeat}
          truck={truck}
        />
        {!plan && !loading && <div className="map-empty">Enter a trip to see route options here</div>}
        {plan && (
          <ForecastBar
            start={heatStart}
            hours={heat?.hours ?? 49}
            hour={hour}
            onHour={setHour}
            metric={metric}
            onMetric={setMetric}
            visible={showHeat}
            onVisible={setShowHeat}
            playing={playing}
            onPlaying={setPlaying}
            loading={heatLoading}
            truckNote={truckNote}
          />
        )}
      </main>
    </div>
  )
}

/** Approximate grid spacing, used to size heatmap kernels so they blend seamlessly. */
function gridSpacingMi(hm: Heatmap | null) {
  if (!hm || hm.points.length < 2) return 15
  const [x0, y0] = hm.points[0]
  let best = Infinity
  for (const [x, y] of hm.points.slice(1, 60)) {
    const d = Math.hypot((x - x0) * 69 * Math.cos((y0 * Math.PI) / 180), (y - y0) * 69)
    if (d > 0.5) best = Math.min(best, d)
  }
  return Number.isFinite(best) ? best : 15
}
