"""Weather grid along the trip corridor for hours 0–48 after departure.

The whole 49-hour cube is returned in one response so the frontend slider only
swaps which hour is displayed — no network round-trips while scrubbing.
"""
import math
from datetime import datetime, timedelta

from . import geo
from .providers import forecasts_for
from .risk import assess

HOURS = 49
MAX_POINTS = 260
CORRIDOR_MI = 45


def corridor_grid(routes_geometry: list[list], max_points=MAX_POINTS) -> list[tuple]:
    """Grid points within CORRIDOR_MI of any route, spacing chosen to stay under max_points."""
    samples = [tuple(p) for line in routes_geometry for p in line]
    xs, ys = [p[0] for p in samples], [p[1] for p in samples]
    pad = CORRIDOR_MI / 69
    min_x, max_x, min_y, max_y = min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad

    # Corridor area ≈ total route length × width; pick spacing so the grid fits the budget.
    length_mi = sum(geo.haversine_mi(a, b) for line in routes_geometry for a, b in zip(line, line[1:]))
    area = max(length_mi, 50) * CORRIDOR_MI * 2
    spacing_mi = max(8.0, math.sqrt(area / max_points) * 1.15)

    for _ in range(6):
        pts = _grid(samples, min_x, max_x, min_y, max_y, spacing_mi)
        if len(pts) <= max_points:
            return pts
        spacing_mi *= 1.2
    return pts[:max_points]


def _grid(samples, min_x, max_x, min_y, max_y, spacing_mi):
    lat_step = spacing_mi / 69
    mid_lat = math.radians((min_y + max_y) / 2)
    lon_step = spacing_mi / (69 * max(math.cos(mid_lat), 0.2))
    # Bucket route samples so "near a route?" is a few set lookups, not a full scan.
    cell = CORRIDOR_MI / 69
    buckets = {}
    for p in samples:
        buckets.setdefault((int(p[0] // cell), int(p[1] // cell)), []).append(p)

    out = []
    y = min_y
    while y <= max_y:
        x = min_x
        while x <= max_x:
            if _near(buckets, (x, y), cell):
                out.append((round(x, 3), round(y, 3)))
            x += lon_step
        y += lat_step
    return out


def _near(buckets, p, cell):
    cx, cy = int(p[0] // cell), int(p[1] // cell)
    for dx in (-2, -1, 0, 1, 2):
        for dy in (-2, -1, 0, 1, 2):
            for q in buckets.get((cx + dx, cy + dy), ()):
                if geo.haversine_mi(p, q) <= CORRIDOR_MI:
                    return True
    return False


def build_heatmap(routes_geometry, departure: datetime, load_lb: float) -> dict:
    start = departure.replace(microsecond=0)  # hour 0 = departure; Forecast.at() picks the nearest hour
    points = corridor_grid(routes_geometry)
    forecasts = forecasts_for(points)

    wind, rain, snow, risk = [], [], [], []
    for p in points:
        fc = forecasts[p]
        w, r, s, k = [], [], [], []
        for h in range(HOURS):
            v = fc.at(start + timedelta(hours=h))
            if v is None:
                w.append(None); r.append(None); s.append(None); k.append(None)
                continue
            w.append(round(v["wind_mph"], 1))
            r.append(round(v["rain_in_hr"], 3))
            s.append(round(v["snow_in_hr"], 3))
            k.append(int(assess(v["wind_mph"], v["rain_in_hr"], v["snow_in_hr"], load_lb).level))
        wind.append(w); rain.append(r); snow.append(s); risk.append(k)

    return {
        "start": start.isoformat(),
        "hours": HOURS,
        "points": [[x, y] for x, y in points],
        "wind": wind, "rain": rain, "snow": snow, "risk": risk,
    }
