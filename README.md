# SafeHaul: Weather-Aware Truck Routing

A truck driver enters origin, destination, departure time and load weight. SafeHaul finds 3 routes and forecasts the weather at each checkpoint **for the hour the truck will actually be there**. It then rates the risk against the load rules and recommends the safest route, explaining why.

**Stack:** Django + DRF (API) · React + TypeScript + MapLibre GL (UI) · OSRM (routing) · Open-Meteo (weather) · Photon/OSM (geocoding). None of the APIs needs a key.

## Run locally

```bash
# backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py test routing     # rules & ranking tests
.venv/bin/python manage.py runserver 8000

# frontend (separate terminal)
cd frontend && npm install && npm run dev   # http://localhost:5173, /api proxied to :8000
```

## How it works

```
POST /api/plan ─► OSRM: direct route + alternatives (+ via-point routes, in parallel)
               ─► pick 3 distinct routes (<80% overlap, ≤1.6× fastest time)
               ─► checkpoints every 10/25/50 mi, ETA from OSRM per-segment durations
               ─► Open-Meteo hourly forecast at each checkpoint, at its ETA hour
               ─► risk per checkpoint ─► miles per risk level ─► rank ─► explanation
GET /api/heatmap/<trip_id> ─► corridor grid × 49 hours (0–48 h after departure)
```

### Routes
The public OSRM server often returns fewer than 3 alternatives on long trips. To fill the gap, the backend also routes through via-points offset to either side of the straight line. It keeps a candidate only if it overlaps less than 80% with the routes already kept and takes at most 60% longer than the fastest. All requests run concurrently. OSRM only has a car profile, so durations are multiplied by `TRUCK_DURATION_FACTOR` (default 1.1).

### Checkpoints and ETAs
Checkpoints sit at departure, every N miles and at the destination. A checkpoint's ETA is departure plus the summed OSRM segment durations up to that point, so slow city stretches and fast interstates both count. Weather is the forecast hour nearest to that ETA. Nearby checkpoints share one lookup on a 0.1° grid, and lookups are cached for 30 min.

### Risk rules (`backend/routing/risk.py`)
| | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | <25 | 25–34 | 35–44 | 45–54 | ≥55 |
| Rain (in/hr) | <0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | >1.00 |
| Snow (in/hr) | <0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | >3.0 |

- **Boundaries:** the table's ranges overlap, so each band is read as `[lower, upper)`. For example, 0.25 in/hr rain is High. The exception is the top of rain and snow: the table says No Travel is strictly ">", so 1.00 in/hr rain is still Severe.
- **Load rules** apply to wind: ≥55 → No Travel; 45–54 with load >30,000 lb → No Travel; 35–44 with load >40,000 lb → Severe. They can only raise the level, never lower it.
- **Checkpoint risk** = the worst of wind, rain and snow. The UI shows which condition caused it.
- **Wind** is sustained 10 m wind speed. Gusts are shown for context but don't affect the rating.

### Scoring and recommendation (`backend/routing/planner.py`)
- Each stretch between two checkpoints takes the **worse** risk of its two ends. This is conservative: a hazard at either end is never averaged away, and the stretches add up exactly to the route length. The map colors the route line with these same stretches, so what you see is what was scored.
- Average risk is weighted by distance, on a 0–4 scale.
- Ranking key: `(No-Travel miles, Severe+ miles, High miles, avg risk, duration)`. No-Travel miles come first because a route the rules forbid should never win. They also count toward "Severe+" miles.
- The explanation names the deciding factor. If a faster route lost, it says so and gives the reason, e.g. "Route A is 3 h 26 min faster, but this route is safer: it has fewer high-risk miles (0 vs 50 mi)."

### Heatmap and slider
- Grid points cover a 45-mile corridor around all routes (≤260 points). The heatmap endpoint returns all **49 hours × 4 layers** (risk for this load, wind, rain, snow) in one response, after the routes are already on screen.
- Every value is a property on its point, so moving the slider or switching layers only swaps a MapLibre paint expression. No data is re-uploaded and no request is made, which keeps scrubbing and playback smooth.
- Each layer is mapped onto the same 0–4 risk scale using the table's thresholds, so colors mean the same thing everywhere.
- The field is drawn with blurred circles instead of MapLibre's additive `heatmap` layer. An additive heatmap sums overlapping points, so two "Low" neighbours would show up as "Moderate".
- A truck marker shows where the selected route's truck is at the slider's hour, which connects the forecast to the trip.

## Deployment
- **Frontend:** Cloudflare Pages, project root `frontend`, build `npm run build`, output `dist`, env `VITE_API_BASE=https://truckroute-api.discuvr.org/api`.
- **Backend:** runs on a VM, because Django isn't supported on Cloudflare's Python Workers. Use gunicorn behind nginx; see `deploy/` and `backend/.env.example`. The file-based cache is shared across gunicorn workers.

## Limitations
- The public OSRM demo server is slow (5–10 s cold) and has a fair-use policy. Point `OSRM_URL` at a self-hosted OSRM, or swap in another provider, for production.
- There's no truck-specific routing (bridge heights, hazmat). The table rules are applied to model forecasts as given.
- The forecast horizon is about 14 days, so departures are limited to 12 days ahead.
