import { useEffect } from 'react'
import { formatTime, RISK_COLORS } from '../lib/format'
import type { HeatMetric } from '../lib/geo'

const METRICS: { id: HeatMetric; label: string; scale: string[] }[] = [
  { id: 'risk', label: 'Risk for this load', scale: ['Low', 'Mod', 'High', 'Severe', 'No travel'] },
  { id: 'wind', label: 'Wind', scale: ['<25', '25', '35', '45', '55+ mph'] },
  { id: 'rain', label: 'Rain', scale: ['<0.1', '0.1', '0.25', '0.5', '1+ in/hr'] },
  { id: 'snow', label: 'Snow', scale: ['<0.5', '0.5', '1', '2', '3+ in/hr'] },
]

interface Props {
  start: Date
  hours: number
  hour: number
  onHour: (h: number) => void
  metric: HeatMetric
  onMetric: (m: HeatMetric) => void
  visible: boolean
  onVisible: (v: boolean) => void
  playing: boolean
  onPlaying: (p: boolean) => void
  loading: boolean
  truckNote: string | null
}

export function ForecastBar(p: Props) {
  const { start, hours, hour, onHour, playing, onPlaying } = p
  const at = new Date(start.getTime() + hour * 3600_000)
  const scale = METRICS.find((m) => m.id === p.metric)!.scale

  // ~6 frames/sec: fast enough to read as motion, slow enough to follow.
  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => onHour((hour + 1) % hours), 170)
    return () => clearInterval(t)
  }, [playing, hour, hours, onHour])

  return (
    <div className={`forecast-bar ${p.visible ? '' : 'collapsed'}`}>
      <div className="fb-top">
        <label className="toggle">
          <input type="checkbox" checked={p.visible} onChange={(e) => p.onVisible(e.target.checked)} />
          <span>Weather heatmap</span>
        </label>
        {p.visible && (
          <div className="segmented small" role="radiogroup" aria-label="Heatmap layer">
            {METRICS.map((m) => (
              <button key={m.id} role="radio" aria-checked={p.metric === m.id} className={p.metric === m.id ? 'on' : ''} onClick={() => p.onMetric(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        )}
        {p.loading && (
          <span className="fb-loading">
            <span className="spinner small" /> Loading 48-hour forecast…
          </span>
        )}
      </div>

      {p.visible && !p.loading && (
        <>
          <div className="fb-slider">
            <button className="play" onClick={() => onPlaying(!playing)} aria-label={playing ? 'Pause' : 'Play forecast'}>
              {playing ? '❚❚' : '▶'}
            </button>
            <div className="slider-wrap">
              <input
                type="range"
                min={0}
                max={hours - 1}
                value={hour}
                aria-label="Forecast hour"
                aria-valuetext={`${formatTime(at)}, ${hour} hours after departure`}
                onChange={(e) => {
                  onPlaying(false)
                  onHour(Number(e.target.value))
                }}
              />
              <div className="ticks" aria-hidden>
                {[0, 12, 24, 36, 48].map((h) => (
                  <span key={h} style={{ left: `${(h / (hours - 1)) * 100}%` }}>+{h}h</span>
                ))}
              </div>
            </div>
            <div className="fb-time">
              <strong>{formatTime(at)}</strong>
              <span>+{hour}h from departure</span>
            </div>
          </div>
          <div className="fb-bottom">
            <div className="scale">
              {scale.map((s, i) => (
                <span key={s}>
                  <i style={{ background: RISK_COLORS[i] }} />
                  {s}
                </span>
              ))}
            </div>
            {p.truckNote && <span className="truck-note">🚚 {p.truckNote}</span>}
          </div>
        </>
      )}
    </div>
  )
}
