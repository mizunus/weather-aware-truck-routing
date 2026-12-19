import { useState } from 'react'
import type { Place, PlanRequest } from '../lib/api'
import { nextFullHour, toLocalInput } from '../lib/format'
import { PlaceInput } from './PlaceInput'

const EXAMPLES: { label: string; origin: Place; destination: Place }[] = [
  {
    label: 'Denver → Salt Lake City',
    origin: { label: 'Denver, Colorado, United States', lon: -104.9903, lat: 39.7392 },
    destination: { label: 'Salt Lake City, Utah, United States', lon: -111.891, lat: 40.7608 },
  },
  {
    label: 'Chicago → Minneapolis',
    origin: { label: 'Chicago, Illinois, United States', lon: -87.6244, lat: 41.8756 },
    destination: { label: 'Minneapolis, Minnesota, United States', lon: -93.265, lat: 44.9778 },
  },
  {
    label: 'Dallas → Kansas City',
    origin: { label: 'Dallas, Texas, United States', lon: -96.797, lat: 32.7767 },
    destination: { label: 'Kansas City, Missouri, United States', lon: -94.5786, lat: 39.0997 },
  },
]

const LOAD_PRESETS = [
  { label: 'Light', lb: 15_000 },
  { label: '30k', lb: 30_000 },
  { label: '40k', lb: 40_000 },
  { label: 'Full', lb: 45_000 },
]
const INTERVALS = [10, 25, 50] as const

interface Props {
  loading: boolean
  onSubmit: (req: PlanRequest) => void
}

export function TripForm({ loading, onSubmit }: Props) {
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destination, setDestination] = useState<Place | null>(null)
  const [departure, setDeparture] = useState(() => toLocalInput(nextFullHour()))
  const [load, setLoad] = useState(35_000)
  const [intervalMi, setIntervalMi] = useState<(typeof INTERVALS)[number]>(25)

  // Bounds for the picker, fixed at mount so renders stay pure.
  const [[minDeparture, maxDeparture]] = useState(() => {
    const now = new Date()
    return [toLocalInput(now), toLocalInput(new Date(now.getTime() + 12 * 86400_000))]
  })
  const ready = origin && destination && departure && !loading

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!origin || !destination) return
    onSubmit({ origin, destination, departure: new Date(departure).toISOString(), load_lb: load, interval_mi: intervalMi })
  }

  return (
    <form className="trip-form" onSubmit={submit}>
      <div className="places">
        <PlaceInput label="From" placeholder="City or address" value={origin} onChange={setOrigin} marker="origin" />
        <button
          type="button"
          className="swap"
          title="Swap origin and destination"
          aria-label="Swap origin and destination"
          onClick={() => {
            setOrigin(destination)
            setDestination(origin)
          }}
        >
          ⇅
        </button>
        <PlaceInput label="To" placeholder="City or address" value={destination} onChange={setDestination} marker="destination" />
      </div>

      {!origin && !destination && (
        <div className="examples">
          <span>Try:</span>
          {EXAMPLES.map((ex) => (
            <button
              type="button"
              key={ex.label}
              className="chip"
              onClick={() => {
                setOrigin(ex.origin)
                setDestination(ex.destination)
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      )}

      <div className="field">
        <label htmlFor="departure">Departure</label>
        <input
          id="departure"
          type="datetime-local"
          value={departure}
          min={minDeparture}
          max={maxDeparture}
          onChange={(e) => setDeparture(e.target.value)}
          required
        />
      </div>

      <div className="field">
        <label htmlFor="load">
          Load weight <span className="hint">affects wind risk above 30,000 and 40,000 lb</span>
        </label>
        <div className="load-row">
          <input
            id="load"
            type="range"
            min={0}
            max={80_000}
            step={1_000}
            value={load}
            onChange={(e) => setLoad(Number(e.target.value))}
          />
          <div className="number-unit">
            <input
              type="number"
              min={0}
              max={200_000}
              step={500}
              value={load}
              aria-label="Load weight in pounds"
              onChange={(e) => setLoad(Math.max(0, Number(e.target.value)))}
            />
            <span>lb</span>
          </div>
        </div>
        <div className="presets">
          {LOAD_PRESETS.map((p) => (
            <button type="button" key={p.lb} className={`chip ${load === p.lb ? 'on' : ''}`} onClick={() => setLoad(p.lb)}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="label">Weather checkpoint every</span>
        <div className="segmented" role="radiogroup" aria-label="Checkpoint interval">
          {INTERVALS.map((mi) => (
            <button
              type="button"
              role="radio"
              aria-checked={intervalMi === mi}
              key={mi}
              className={intervalMi === mi ? 'on' : ''}
              onClick={() => setIntervalMi(mi)}
            >
              {mi} mi
            </button>
          ))}
        </div>
      </div>

      <button type="submit" className="primary" disabled={!ready}>
        {loading ? (
          <>
            <span className="spinner" aria-hidden /> Planning…
          </>
        ) : (
          'Find safest route'
        )}
      </button>
      {!loading && (!origin || !destination) && (
        <p className="form-hint">Pick both places from the suggestions to continue.</p>
      )}
    </form>
  )
}
