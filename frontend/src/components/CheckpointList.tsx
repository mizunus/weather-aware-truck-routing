import type { Checkpoint } from '../lib/api'
import { formatTime, riskColor } from '../lib/format'

interface Props {
  checkpoints: Checkpoint[]
  focused: number | null
  onFocus: (index: number) => void
}

const DRIVER_ICON = { wind: '💨', rain: '🌧', snow: '❄', none: '' }

/** Timeline of checkpoints; problem stops are visually emphasised. */
export function CheckpointList({ checkpoints, focused, onFocus }: Props) {
  const risky = checkpoints.filter((c) => c.risk > 0).length
  return (
    <section className="checkpoints">
      <h3>
        Checkpoints <span>{checkpoints.length} stops · {risky ? `${risky} with elevated risk` : 'all low risk'}</span>
      </h3>
      <ol>
        {checkpoints.map((c, i) => (
          <li key={i}>
            <button className={`${focused === i ? 'focused' : ''} ${c.risk > 0 ? 'elevated' : ''}`} onClick={() => onFocus(i)}>
              <span className="dot" style={{ background: riskColor(c.risk) }} />
              <span className="cp-mile">{i === checkpoints.length - 1 ? 'Arrive' : i === 0 ? 'Depart' : `mi ${Math.round(c.mile)}`}</span>
              <span className="cp-eta">{formatTime(c.eta)}</span>
              <span className="cp-wx">
                {Math.round(c.wind_mph)} mph
                {c.rain_in_hr > 0 && ` · ${c.rain_in_hr.toFixed(2)}″ rain`}
                {c.snow_in_hr > 0 && ` · ${c.snow_in_hr.toFixed(2)}″ snow`}
              </span>
              <span className="cp-risk" style={{ color: c.risk > 0 ? riskColor(c.risk) : undefined }}>
                {DRIVER_ICON[c.driver]} {c.risk_label}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
