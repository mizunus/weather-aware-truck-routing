"""Trip planning pipeline: routes → checkpoints (with ETAs) → weather → risk → ranking."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from . import geo
from .providers import ProviderError, RawRoute, forecasts_for, osrm_route
from .risk import Risk, assess

ROUTE_COUNT = 3
MAX_OVERLAP = 0.8          # an alternative must differ from every kept route by ≥20%
MAX_DETOUR = 1.6           # and take at most 60% longer than the fastest
VIA_CANDIDATES = [(0.5, 0.12), (0.5, -0.12), (0.5, 0.25), (0.5, -0.25), (0.35, 0.18), (0.65, -0.18)]


# --------------------------------------------------------------------------- routes

def find_routes(origin, destination) -> list[RawRoute]:
    """Up to 3 meaningfully different routes.

    OSRM often returns fewer than 3 alternatives for long trips, so the gap is filled by
    routing through via-points offset to either side of the straight line and keeping
    only the results that are distinct and not absurd detours.
    """
    # Fired concurrently with the direct request: the public OSRM server takes seconds
    # per call, so waiting to see whether via-routes are needed would double latency.
    vias = [geo.offset_point(origin, destination, f, o) for f, o in VIA_CANDIDATES]
    with ThreadPoolExecutor(max_workers=len(vias) + 1) as pool:
        via_jobs = [pool.submit(_safe_route, [origin, v, destination]) for v in vias]
        routes = osrm_route([origin, destination])
        if not routes:
            raise ProviderError("No drivable route found between these locations.")
        if len(routes) < ROUTE_COUNT:
            for job in via_jobs:
                routes += job.result()
    return _pick_distinct(routes)


def _safe_route(points):
    try:
        return osrm_route(points)
    except ProviderError:
        return []


def _pick_distinct(routes):
    fastest = min(r.duration_s for r in routes)
    kept = []
    for r in sorted(routes, key=lambda r: r.duration_s):
        if r.duration_s > fastest * MAX_DETOUR:
            continue
        sample = r.coords[:: max(1, len(r.coords) // 400)]
        if all(geo.overlap_ratio(sample, k.coords) < MAX_OVERLAP for k in kept):
            kept.append(r)
        if len(kept) == ROUTE_COUNT:
            break
    return kept


# --------------------------------------------------------------------------- checkpoints

@dataclass
class Checkpoint:
    mile: float
    point: tuple
    eta: datetime
    weather: dict | None = None
    risk: Risk = Risk.LOW
    driver: str = "none"


def build_checkpoints(route: RawRoute, departure: datetime, interval_mi: float) -> list[Checkpoint]:
    """A checkpoint at departure, every `interval_mi`, and at the destination.

    ETA uses the routing engine's per-segment durations, so slow urban stretches and
    fast interstates are reflected rather than assuming a constant speed.
    """
    cum_mi = geo.cumulative(route.seg_miles)
    cum_s = geo.cumulative(route.seg_seconds)
    total = cum_mi[-1]
    marks = [i * interval_mi for i in range(int(total // interval_mi) + 1)]
    if total - marks[-1] > 0.5:
        marks.append(total)
    out = []
    for m in marks:
        point, seconds = geo.interpolate_along(route.coords, cum_mi, cum_s, m)
        out.append(Checkpoint(mile=m, point=point, eta=departure + timedelta(seconds=seconds)))
    return out


def apply_weather(checkpoints: list[Checkpoint], forecasts: dict, load_lb: float):
    for cp in checkpoints:
        cp.weather = forecasts[cp.point].at(cp.eta)
        if cp.weather is None:
            raise ProviderError("Part of this trip is beyond the weather forecast window. Choose an earlier departure.")
        a = assess(cp.weather["wind_mph"], cp.weather["rain_in_hr"], cp.weather["snow_in_hr"], load_lb)
        cp.risk, cp.driver = a.level, a.driver


# --------------------------------------------------------------------------- scoring

@dataclass
class RouteSummary:
    miles_by_level: dict = field(default_factory=lambda: {lvl: 0.0 for lvl in Risk})
    avg_risk: float = 0.0
    max_risk: Risk = Risk.LOW
    duration_s: float = 0.0
    distance_mi: float = 0.0

    @property
    def sort_key(self):
        """Assessment priority: severe miles, high miles, avg risk, travel time.

        No Travel miles are counted first — a route the rules forbid can never beat one
        they allow. They are also included in "severe miles" (No Travel ⊃ Severe).
        """
        return (
            round(self.miles_by_level[Risk.NO_TRAVEL], 1),
            round(self.severe_or_worse_mi, 1),
            round(self.miles_by_level[Risk.HIGH], 1),
            round(self.avg_risk, 3),
            self.duration_s,
        )

    @property
    def severe_or_worse_mi(self):
        return self.miles_by_level[Risk.SEVERE] + self.miles_by_level[Risk.NO_TRAVEL]


def summarize(checkpoints: list[Checkpoint], duration_s: float) -> RouteSummary:
    """Each stretch between consecutive checkpoints takes the worse of its two ends.

    That's conservative: hazardous weather at either end is never diluted, and the
    stretch lengths sum exactly to the route length. Average risk is distance-weighted.
    """
    s = RouteSummary(duration_s=duration_s)
    weighted = 0.0
    for a, b in zip(checkpoints, checkpoints[1:]):
        miles = b.mile - a.mile
        level = max(a.risk, b.risk)
        s.miles_by_level[level] += miles
        weighted += miles * level
    s.distance_mi = checkpoints[-1].mile
    s.avg_risk = weighted / s.distance_mi if s.distance_mi else float(checkpoints[0].risk)
    s.max_risk = max(cp.risk for cp in checkpoints)
    return s


def rank(summaries: list[RouteSummary]) -> list[int]:
    """Indices of `summaries`, best first."""
    return sorted(range(len(summaries)), key=lambda i: summaries[i].sort_key)


LETTERS = "ABCDEF"
_FACTOR_TEXT = [
    "it avoids No-Travel conditions ({b:.0f} vs {c:.0f} mi)",
    "it has fewer severe-weather miles ({b:.0f} vs {c:.0f} mi)",
    "it has fewer high-risk miles ({b:.0f} vs {c:.0f} mi)",
    "its average weather risk is lower ({b:.2f} vs {c:.2f} on a 0–4 scale)",
]


def explain(order: list[int], summaries: list[RouteSummary]) -> str:
    """Plain-language reason the recommended route won, naming the trade-off if any."""
    best = summaries[order[0]]
    if best.miles_by_level[Risk.NO_TRAVEL] > 0:
        return "Every route crosses No-Travel conditions. Consider delaying departure."
    if len(order) == 1:
        return "Only one viable route was found."
    if all(s.max_risk == Risk.LOW for s in summaries):
        runner = summaries[order[1]]
        return f"Weather is calm on all routes, so the fastest wins (saves {_mins(runner.duration_s - best.duration_s)})."

    # Explain against the fastest alternative if it's quicker (that's the trade-off a
    # driver will question), otherwise against the runner-up.
    fastest = min(order[1:], key=lambda i: summaries[i].duration_s)
    other = fastest if summaries[fastest].duration_s < best.duration_s - 300 else order[1]
    b, c = best.sort_key, summaries[other].sort_key
    factor = next(k for k in range(len(b)) if b[k] != c[k])
    name = f"Route {LETTERS[other]}"

    if factor == 4:
        return f"Weather risk is equal, so the fastest route wins ({_mins(c[4] - b[4])} faster than {name})."
    reason = _FACTOR_TEXT[factor].format(b=b[factor], c=c[factor])
    if other == fastest:
        return f"{name} is {_mins(b[4] - c[4])} faster, but this route is safer: {reason}."
    return f"Safest option: compared with {name}, {reason}."


def _mins(seconds: float) -> str:
    m = round(seconds / 60)
    return f"{m // 60} h {m % 60} min" if m >= 60 else f"{m} min"


# --------------------------------------------------------------------------- orchestration

def plan_trip(origin, destination, departure: datetime, load_lb: float, interval_mi: float) -> dict:
    departure = departure.replace(microsecond=0)
    routes = find_routes(origin, destination)
    all_cps = [build_checkpoints(r, departure, interval_mi) for r in routes]
    forecasts = forecasts_for({cp.point for cps in all_cps for cp in cps})
    for cps in all_cps:
        apply_weather(cps, forecasts, load_lb)

    summaries = [summarize(cps, r.duration_s) for r, cps in zip(routes, all_cps)]
    order = rank(summaries)
    best = order[0]
    reason = explain(order, summaries)

    return {
        "routes": [_route_payload(i, r, cps, s, order) for i, (r, cps, s) in enumerate(zip(routes, all_cps, summaries))],
        "recommended": best,
        "reason": reason,
        "bounds": _bounds(routes),
    }


def _route_payload(i, route: RawRoute, cps, s: RouteSummary, order):
    return {
        "id": i,
        "rank": order.index(i) + 1,
        "geometry": [[round(x, 5), round(y, 5)] for x, y in geo.simplify(route.coords)],
        "via": route.via,
        "distance_mi": round(route.distance_mi, 1),
        "duration_s": round(route.duration_s),
        "arrival": cps[-1].eta.isoformat(),
        "summary": {
            "miles_by_level": {lvl.label: round(m, 1) for lvl, m in s.miles_by_level.items()},
            "severe_mi": round(s.severe_or_worse_mi, 1),
            "high_mi": round(s.miles_by_level[Risk.HIGH], 1),
            "no_travel_mi": round(s.miles_by_level[Risk.NO_TRAVEL], 1),
            "avg_risk": round(s.avg_risk, 2),
            "max_risk": s.max_risk.label,
        },
        "checkpoints": [
            {
                "mile": round(cp.mile, 1),
                "lon": round(cp.point[0], 5),
                "lat": round(cp.point[1], 5),
                "eta": cp.eta.isoformat(),
                "risk": int(cp.risk),
                "risk_label": cp.risk.label,
                "driver": cp.driver,
                **{k: round(v, 2) if v is not None else None for k, v in cp.weather.items()},
            }
            for cp in cps
        ],
    }


def _bounds(routes):
    xs = [c[0] for r in routes for c in r.coords]
    ys = [c[1] for r in routes for c in r.coords]
    return [min(xs), min(ys), max(xs), max(ys)]
