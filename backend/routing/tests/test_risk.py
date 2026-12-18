from django.test import SimpleTestCase

from routing.risk import Risk, assess, rain_risk, snow_risk, wind_risk

L, M, H, S, N = Risk.LOW, Risk.MODERATE, Risk.HIGH, Risk.SEVERE, Risk.NO_TRAVEL
LIGHT = 10_000


class WindTableTests(SimpleTestCase):
    def test_bands_and_boundaries(self):
        cases = [(0, L), (24.9, L), (25, M), (34.9, M), (35, H), (44.9, H), (45, S), (54.9, S), (55, N), (80, N)]
        for mph, expected in cases:
            with self.subTest(mph=mph):
                self.assertEqual(wind_risk(mph, LIGHT), expected)


class WindLoadRuleTests(SimpleTestCase):
    def test_55_plus_is_no_travel_for_any_load(self):
        self.assertEqual(wind_risk(55, 0), N)

    def test_45_54_over_30k_is_no_travel(self):
        self.assertEqual(wind_risk(45, 30_001), N)
        self.assertEqual(wind_risk(54.9, 45_000), N)

    def test_45_54_at_exactly_30k_is_unchanged(self):
        self.assertEqual(wind_risk(50, 30_000), S)

    def test_35_44_over_40k_is_severe(self):
        self.assertEqual(wind_risk(35, 40_001), S)
        self.assertEqual(wind_risk(44.9, 79_000), S)

    def test_35_44_between_30k_and_40k_stays_high(self):
        self.assertEqual(wind_risk(40, 35_000), H)
        self.assertEqual(wind_risk(40, 40_000), H)

    def test_load_does_not_affect_lower_winds(self):
        self.assertEqual(wind_risk(30, 80_000), M)


class PrecipTests(SimpleTestCase):
    def test_rain(self):
        cases = [(0, L), (0.09, L), (0.10, M), (0.24, M), (0.25, H), (0.49, H), (0.50, S), (1.00, S), (1.01, N)]
        for v, expected in cases:
            with self.subTest(rain=v):
                self.assertEqual(rain_risk(v), expected)

    def test_snow(self):
        cases = [(0, L), (0.49, L), (0.5, M), (1.0, H), (2.0, S), (3.0, S), (3.01, N)]
        for v, expected in cases:
            with self.subTest(snow=v):
                self.assertEqual(snow_risk(v), expected)


class AssessTests(SimpleTestCase):
    def test_worst_condition_wins(self):
        a = assess(wind_mph=10, rain_in_hr=0.3, snow_in_hr=0.6, load_lb=LIGHT)
        self.assertEqual(a.level, H)
        self.assertEqual(a.driver, "rain")

    def test_load_rule_can_dominate(self):
        a = assess(wind_mph=40, rain_in_hr=0.3, snow_in_hr=0, load_lb=42_000)
        self.assertEqual(a.level, S)
        self.assertEqual(a.driver, "wind")

    def test_calm(self):
        self.assertEqual(assess(5, 0, 0, LIGHT).driver, "none")
