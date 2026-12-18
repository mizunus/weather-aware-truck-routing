import type { RiskLevel } from './api'

export const RISK_LABELS = ['Low', 'Moderate', 'High', 'Severe', 'No Travel'] as const
export const RISK_COLORS = ['#22a06b', '#e2b203', '#f38a3f', '#e34935', '#5e1a8c'] as const
export const ROUTE_LETTERS = ['A', 'B', 'C', 'D']

export const riskColor = (level: RiskLevel | number) => RISK_COLORS[level] ?? RISK_COLORS[0]

export function formatDuration(seconds: number) {
  const total = Math.round(seconds / 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? `${h} h ${m.toString().padStart(2, '0')} m` : `${m} min`
}

const timeFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

export const formatTime = (iso: string | Date) => timeFmt.format(new Date(iso))

export const formatMiles = (mi: number) => `${Math.round(mi).toLocaleString()} mi`

/** Value for <input type="datetime-local"> in the browser's zone. */
export function toLocalInput(d: Date) {
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function nextFullHour() {
  const d = new Date()
  d.setMinutes(0, 0, 0)
  d.setHours(d.getHours() + 1)
  return d
}
