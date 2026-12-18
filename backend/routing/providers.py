"""Thin clients for third-party APIs: OSRM (routing), Open-Meteo (weather), Photon (geocoding)."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import requests
from django.conf import settings
from django.core.cache import cache

TIMEOUT = 20
session = requests.Session()
session.headers["User-Agent"] = settings.HTTP_USER_AGENT


class ProviderError(Exception):
    pass


# --------------------------------------------------------------------------- routing

@dataclass
class RawRoute:
    coords: list            # [(lon, lat), ...] full-resolution geometry
    seg_miles: list         # per-segment distance between consecutive coords
    seg_seconds: list       # per-segment travel time
    distance_mi: float
    duration_s: float
    via: str = ""           # major roads, e.g. "I 25, US 287"


def osrm_route(points) -> list[RawRoute]:
    """Route through `points` [(lon, lat), ...]. Returns main route plus OSRM alternatives."""
    path = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in points)
    params = {
        "overview": "full",
        "geometries": "geojson",
        "annotations": "distance,duration",
        "steps": "true",   # needed for road refs ("I 80") used to label routes
        "alternatives": "3" if len(points) == 2 else "false",
    }
    try:
        resp = session.get(f"{settings.OSRM_URL}/route/v1/driving/{path}", params=params, timeout=TIMEOUT)
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        raise ProviderError(f"Routing service unavailable: {exc}") from exc
    if data.get("code") != "Ok":
        if data.get("code") == "NoRoute":
            return []
        raise ProviderError(data.get("message") or "Routing failed")

    factor = settings.TRUCK_DURATION_FACTOR
    routes = []
    for r in data["routes"]:
        seg_m, seg_s = [], []
        for leg in r["legs"]:
            seg_m += leg["annotation"]["distance"]
            seg_s += leg["annotation"]["duration"]
        coords = [tuple(c) for c in r["geometry"]["coordinates"]]
        # Multi-leg routes repeat the via point; annotations already skip it, so trim coords to match.
        if len(coords) != len(seg_m) + 1:
            coords = _dedupe_consecutive(coords)
        if len(coords) != len(seg_m) + 1:
            continue
        routes.append(RawRoute(
            coords=coords,
            seg_miles=[m / 1609.344 for m in seg_m],
            seg_seconds=[s * factor for s in seg_s],
            distance_mi=r["distance"] / 1609.344,
            duration_s=r["duration"] * factor,
            via=_via_label(r["legs"]),
        ))
    return routes


def _via_label(legs, top=2) -> str:
    """The highways carrying the most miles, e.g. "I 80, US 40"."""
    miles = {}
    for leg in legs:
        for step in leg.get("steps", []):
            ref = (step.get("ref") or "").split(";")[0].strip()
            if ref:
                miles[ref] = miles.get(ref, 0) + step["distance"]
    ranked = sorted(miles, key=miles.get, reverse=True)[:top]
    return ", ".join(ranked)


def _dedupe_consecutive(coords):
    out = [coords[0]]
    for c in coords[1:]:
        if c != out[-1]:
            out.append(c)
    return out


# --------------------------------------------------------------------------- weather

HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,snowfall,temperature_2m"
WEATHER_GRID_DEG = 0.1  # ~7 mi; nearby checkpoints share one forecast lookup


def _grid_key(lon, lat):
    return round(lon / WEATHER_GRID_DEG) * WEATHER_GRID_DEG, round(lat / WEATHER_GRID_DEG) * WEATHER_GRID_DEG


class Forecast:
    """Hourly series for one location, indexed by UTC hour."""

    def __init__(self, hourly: dict):
        self.start = datetime.fromisoformat(hourly["time"][0]).replace(tzinfo=timezone.utc)
        self.series = {k: hourly[k] for k in ("wind_speed_10m", "wind_gusts_10m", "rain", "snowfall", "temperature_2m")}
        self.length = len(hourly["time"])

    def at(self, when: datetime) -> dict | None:
        """Forecast for the hour nearest to `when` (None if outside the forecast window)."""
        idx = round((when - self.start).total_seconds() / 3600)
        if not 0 <= idx < self.length:
            return None
        v = {k: s[idx] for k, s in self.series.items()}
        if v["wind_speed_10m"] is None:
            return None
        return {
            "wind_mph": v["wind_speed_10m"],
            "gust_mph": v["wind_gusts_10m"] or 0.0,
            "rain_in_hr": v["rain"] or 0.0,
            "snow_in_hr": v["snowfall"] or 0.0,
            "temp_f": v["temperature_2m"],
        }


def forecasts_for(points) -> dict:
    """Map each (lon, lat) in `points` to a Forecast. Batched, de-duplicated and cached."""
    keys = {p: _grid_key(*p) for p in points}
    unique = set(keys.values())
    found = cache.get_many([_cache_key(k) for k in unique])
    by_key = {k: found[_cache_key(k)] for k in unique if _cache_key(k) in found}

    missing = [k for k in unique if k not in by_key]
    for i in range(0, len(missing), settings.WEATHER_BATCH_SIZE):
        chunk = missing[i:i + settings.WEATHER_BATCH_SIZE]
        fetched = _fetch_open_meteo(chunk)
        cache.set_many({_cache_key(k): f for k, f in fetched.items()}, timeout=settings.WEATHER_CACHE_SECONDS)
        by_key.update(fetched)
    return {p: by_key[k] for p, k in keys.items()}


def _cache_key(k):
    return f"wx:{k[0]:.1f}:{k[1]:.1f}"


def _fetch_open_meteo(keys) -> dict:
    params = {
        "latitude": ",".join(f"{lat:.2f}" for _, lat in keys),
        "longitude": ",".join(f"{lon:.2f}" for lon, _ in keys),
        "hourly": HOURLY_VARS,
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",   # rain & snowfall both in inches (per preceding hour)
        "temperature_unit": "fahrenheit",
        "timezone": "GMT",
        "past_days": 1,
        "forecast_days": 16,
    }
    try:
        resp = session.get(settings.OPEN_METEO_URL, params=params, timeout=TIMEOUT)
        resp.raise_for_status()
        data = resp.json()
    except (requests.RequestException, ValueError) as exc:
        raise ProviderError(f"Weather service unavailable: {exc}") from exc
    if isinstance(data, dict):
        data = [data]
    return {k: Forecast(d["hourly"]) for k, d in zip(keys, data)}


def forecast_horizon() -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=15)


# --------------------------------------------------------------------------- geocoding

def geocode(query: str, limit: int = 6) -> list[dict]:
    key = f"geo:{query.lower().strip()}:{limit}"
    if (hit := cache.get(key)) is not None:
        return hit
    try:
        resp = session.get(settings.PHOTON_URL, params={"q": query, "limit": limit, "lang": "en"}, timeout=10)
        resp.raise_for_status()
        features = resp.json().get("features", [])
    except (requests.RequestException, ValueError) as exc:
        raise ProviderError(f"Geocoding unavailable: {exc}") from exc
    results = [_format_place(f) for f in features]
    cache.set(key, results, timeout=24 * 3600)
    return results


def _format_place(f) -> dict:
    p = f["properties"]
    name = p.get("name") or " ".join(filter(None, [p.get("housenumber"), p.get("street")]))
    context = [p.get("city"), p.get("state"), p.get("country")]
    context = [c for c in dict.fromkeys(context) if c and c != name]
    lon, lat = f["geometry"]["coordinates"]
    return {"label": ", ".join([name, *context]) if name else ", ".join(context),
            "name": name, "context": ", ".join(context), "lon": lon, "lat": lat}
