"""Weather risk classification — a direct encoding of the assessment's rule table.

Boundary convention: each band is [lower, upper). So 25.0 mph wind is Moderate,
0.25 in/hr rain is High, 1.00 in/hr rain is Severe (No Travel is strictly ">1.00").
For wind the table explicitly says "≥55", which this convention matches.
"""
from dataclasses import dataclass
from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return self.name.replace("_", " ").title()


# Upper bounds (exclusive) for Low, Moderate, High, Severe. Anything beyond is No Travel.
WIND_MPH = (25, 35, 45, 55)
# Rain/snow: table lists Severe as "0.50–1.00" and No Travel as ">1.00",
# so the top bound is inclusive. Handled in _band() via `inclusive_top`.
RAIN_IN_HR = (0.10, 0.25, 0.50, 1.00)
SNOW_IN_HR = (0.5, 1.0, 2.0, 3.0)

HEAVY_LOAD_LB = 30_000
VERY_HEAVY_LOAD_LB = 40_000


def _band(value: float, bounds: tuple, inclusive_top: bool = False) -> Risk:
    for level, upper in enumerate(bounds):
        is_last = level == len(bounds) - 1
        if value < upper or (inclusive_top and is_last and value == upper):
            return Risk(level)
    return Risk.NO_TRAVEL


def wind_risk(wind_mph: float, load_lb: float) -> Risk:
    """Wind band, then load rules (which can only make it worse)."""
    level = _band(wind_mph, WIND_MPH)
    if wind_mph >= 55:
        return Risk.NO_TRAVEL
    if 45 <= wind_mph < 55 and load_lb > HEAVY_LOAD_LB:
        return Risk.NO_TRAVEL
    if 35 <= wind_mph < 45 and load_lb > VERY_HEAVY_LOAD_LB:
        return max(level, Risk.SEVERE)
    return level


def rain_risk(rain_in_hr: float) -> Risk:
    return _band(rain_in_hr, RAIN_IN_HR, inclusive_top=True)


def snow_risk(snow_in_hr: float) -> Risk:
    return _band(snow_in_hr, SNOW_IN_HR, inclusive_top=True)


@dataclass(frozen=True)
class Assessment:
    level: Risk
    wind: Risk
    rain: Risk
    snow: Risk

    @property
    def driver(self) -> str:
        """Which condition determines the overall level (for UI explanation)."""
        if self.level == Risk.LOW:
            return "none"
        for name in ("wind", "snow", "rain"):
            if getattr(self, name) == self.level:
                return name
        return "none"


def assess(wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_lb: float) -> Assessment:
    """Overall checkpoint risk = worst of the three conditions."""
    w, r, s = wind_risk(wind_mph, load_lb), rain_risk(rain_in_hr), snow_risk(snow_in_hr)
    return Assessment(level=max(w, r, s), wind=w, rain=r, snow=s)
