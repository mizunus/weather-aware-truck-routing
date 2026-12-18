"""Small geometry helpers. Coordinates are (lon, lat) tuples, matching GeoJSON."""
import math
from bisect import bisect_left

EARTH_RADIUS_MI = 3958.8
METERS_PER_MILE = 1609.344


def haversine_mi(a, b) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(h))


def cumulative(values) -> list[float]:
    out, total = [0.0], 0.0
    for v in values:
        total += v
        out.append(total)
    return out


def interpolate_along(coords, cum_miles, cum_seconds, target_mi):
    """Point and elapsed seconds at `target_mi` along a polyline."""
    i = bisect_left(cum_miles, target_mi)
    if i <= 0:
        return coords[0], cum_seconds[0]
    if i >= len(coords):
        return coords[-1], cum_seconds[-1]
    seg = cum_miles[i] - cum_miles[i - 1]
    t = 0.0 if seg == 0 else (target_mi - cum_miles[i - 1]) / seg
    a, b = coords[i - 1], coords[i]
    point = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    seconds = cum_seconds[i - 1] + (cum_seconds[i] - cum_seconds[i - 1]) * t
    return point, seconds


def simplify(coords, tolerance_deg=0.002):
    """Iterative Douglas–Peucker; keeps map payloads small without visible change."""
    if len(coords) < 3:
        return list(coords)
    keep = [False] * len(coords)
    keep[0] = keep[-1] = True
    stack = [(0, len(coords) - 1)]
    while stack:
        start, end = stack.pop()
        ax, ay = coords[start]
        bx, by = coords[end]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-12
        max_d, idx = 0.0, None
        for i in range(start + 1, end):
            px, py = coords[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            if d > max_d:
                max_d, idx = d, i
        if idx is not None and max_d > tolerance_deg:
            keep[idx] = True
            stack.extend([(start, idx), (idx, end)])
    return [c for c, k in zip(coords, keep) if k]


def overlap_ratio(route_a, route_b, cell_deg=0.03) -> float:
    """Share of route_a's points that lie in grid cells also visited by route_b."""
    def cell(p):
        return (round(p[0] / cell_deg), round(p[1] / cell_deg))

    cells_b = {cell(p) for p in route_b}
    if not route_a:
        return 0.0
    return sum(cell(p) in cells_b for p in route_a) / len(route_a)


def offset_point(a, b, fraction, offset_ratio):
    """Point at `fraction` along segment a→b, pushed sideways by offset_ratio × |ab|."""
    mx = a[0] + (b[0] - a[0]) * fraction
    my = a[1] + (b[1] - a[1]) * fraction
    # Perpendicular in a locally-scaled frame so the push is roughly isotropic.
    k = math.cos(math.radians(my))
    dx, dy = (b[0] - a[0]) * k, b[1] - a[1]
    return (mx - dy * offset_ratio / k, my + dx * offset_ratio)
