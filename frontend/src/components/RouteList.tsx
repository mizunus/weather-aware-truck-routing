import type { PlanResponse, Route } from '../lib/api'
import { formatDuration, formatMiles, formatTime, RISK_COLORS, RISK_LABELS, ROUTE_LETTERS, riskColor } from '../lib/format'

interface Props {
  plan: PlanResponse
  selected: number
  onSelect: (id: number) => void
}

export function RouteList({ plan, selected, onSelect }: Props) {
  const ordered = [...plan.routes].sort((a, b) => a.rank - b.rank)
  const fastest = Math.min(...plan.routes.map((r) => r.duration_s))
  const blocked = plan.routes[plan.recommended].summary.no_travel_mi > 0

  return (
    <section className="results" aria-label="Route options">
      <div className={`verdict ${blocked ? 'danger' : ''}`}>
        <div className="verdict-title">
          {blocked ? '⚠ No safe route right now' : `✓ Take Route ${ROUTE_LETTERS[plan.recommended]}`}
        </div>
        <p>{plan.reason}</p>
      </div>

      {ordered.map((r) => (
        <RouteCard
          key={r.id}
          route={r}
          recommended={r.id === plan.recommended}
          selected={r.id === selected}
          extraTime={r.duration_s - fastest}
          onSelect={() => onSelect(r.id)}
        />
      ))}

      <RiskLegend />
    </section>
  )
}

function RouteCard({ route, recommended, selected, extraTime, onSelect }: {
  route: Route
  recommended: boolean
  selected: boolean
  extraTime: number
  onSelect: () => void
}) {
  const s = route.summary
  const maxLevel = RISK_LABELS.indexOf(s.max_risk as (typeof RISK_LABELS)[number])
  return (
    <button className={`route-card ${selected ? 'selected' : ''}`} onClick={onSelect} aria-pressed={selected}>
      <div className="route-head">
        <span className="route-letter">{ROUTE_LETTERS[route.id]}</span>
        <div className="route-title">
          <strong>{route.via ? `via ${route.via.split(', ').slice(0, 2).join(', ')}` : `Route ${ROUTE_LETTERS[route.id]}`}</strong>
          <span>
            {formatMiles(route.distance_mi)} · {formatDuration(route.duration_s)}
            {extraTime > 60 && <em> (+{formatDuration(extraTime)})</em>}
          </span>
        </div>
        {recommended && <span className="badge">Recommended</span>}
      </div>

      <RiskBar milesByLevel={s.miles_by_level} />

      <dl className="stats">
        <div>
          <dt>Severe+</dt>
          <dd className={s.severe_mi > 0 ? 'bad' : ''}>{formatMiles(s.severe_mi)}</dd>
        </div>
        <div>
          <dt>High</dt>
          <dd className={s.high_mi > 0 ? 'warn' : ''}>{formatMiles(s.high_mi)}</dd>
        </div>
        <div>
          <dt>Avg risk</dt>
          <dd>{s.avg_risk.toFixed(2)}<small>/4</small></dd>
        </div>
        <div>
          <dt>Arrive</dt>
          <dd>{formatTime(route.arrival)}</dd>
        </div>
      </dl>
      {s.no_travel_mi > 0 && <p className="no-travel">⛔ {formatMiles(s.no_travel_mi)} under No-Travel conditions</p>}
      {s.no_travel_mi === 0 && maxLevel > 0 && (
        <p className="worst">
          Worst: <span style={{ color: riskColor(maxLevel) }}>●</span> {s.max_risk}
        </p>
      )}
    </button>
  )
}

function RiskBar({ milesByLevel }: { milesByLevel: Record<string, number> }) {
  const total = Object.values(milesByLevel).reduce((a, b) => a + b, 0) || 1
  return (
    <div className="risk-bar" role="img" aria-label={RISK_LABELS.map((l) => `${l} ${Math.round(milesByLevel[l] ?? 0)} miles`).join(', ')}>
      {RISK_LABELS.map((label, i) => {
        const mi = milesByLevel[label] ?? 0
        if (!mi) return null
        return <span key={label} style={{ width: `${(mi / total) * 100}%`, background: RISK_COLORS[i] }} title={`${label}: ${formatMiles(mi)}`} />
      })}
    </div>
  )
}

export function RiskLegend() {
  return (
    <ul className="legend">
      {RISK_LABELS.map((l, i) => (
        <li key={l}>
          <span style={{ background: RISK_COLORS[i] }} />
          {l}
        </li>
      ))}
    </ul>
  )
}
