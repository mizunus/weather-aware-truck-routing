from datetime import datetime, timezone

from django.test import SimpleTestCase

from routing.planner import Checkpoint, RouteSummary, build_checkpoints, explain, rank, summarize
from routing.providers import RawRoute
from routing.risk import Risk

T0 = datetime(2026, 1, 1, tzinfo=timezone.utc)


def cps(levels, spacing=10):
    return [Checkpoint(mile=i * spacing, point=(0, 0), eta=T0, risk=Risk(l)) for i, l in enumerate(levels)]


def summary(severe=0, high=0, avg=0.0, hours=10, no_travel=0):
    s = RouteSummary(duration_s=hours * 3600, avg_risk=avg)
    s.miles_by_level[Risk.SEVERE] = severe
    s.miles_by_level[Risk.HIGH] = high
    s.miles_by_level[Risk.NO_TRAVEL] = no_travel
    return s


class SummarizeTests(SimpleTestCase):
    def test_stretch_takes_worse_endpoint_and_miles_sum_to_total(self):
        s = summarize(cps([0, 2, 0, 3]), duration_s=100)
        self.assertEqual(s.miles_by_level[Risk.HIGH], 20)
        self.assertEqual(s.miles_by_level[Risk.SEVERE], 10)
        self.assertEqual(sum(s.miles_by_level.values()), 30)
        self.assertAlmostEqual(s.avg_risk, (2 * 10 + 2 * 10 + 3 * 10) / 30)
        self.assertEqual(s.max_risk, Risk.SEVERE)


class RankTests(SimpleTestCase):
    def test_fewest_severe_beats_everything_else(self):
        a = summary(severe=20, high=0, avg=0.1, hours=5)
        b = summary(severe=10, high=200, avg=2.0, hours=20)
        self.assertEqual(rank([a, b]), [1, 0])

    def test_high_miles_break_severe_tie(self):
        self.assertEqual(rank([summary(high=30), summary(high=10)]), [1, 0])

    def test_avg_risk_breaks_high_tie(self):
        self.assertEqual(rank([summary(avg=0.8), summary(avg=0.3)]), [1, 0])

    def test_time_is_last_tiebreaker(self):
        self.assertEqual(rank([summary(hours=12), summary(hours=11)]), [1, 0])

    def test_no_travel_counts_ahead_of_severe(self):
        self.assertEqual(rank([summary(no_travel=5), summary(severe=100)]), [1, 0])

    def test_explain_names_tradeoff_against_faster_route(self):
        safe, fast = summary(severe=0, hours=12), summary(severe=30, hours=9)
        safe.max_risk = fast.max_risk = Risk.SEVERE
        text = explain([0, 1], [safe, fast])
        self.assertIn("Route B is 3 h 0 min faster", text)
        self.assertIn("severe", text)

    def test_explain_calm_weather(self):
        self.assertIn("calm", explain([1, 0], [summary(hours=10), summary(hours=9)]))

    def test_explain_all_blocked(self):
        self.assertIn("delaying", explain([0], [summary(no_travel=5)]))


class CheckpointTests(SimpleTestCase):
    def test_spacing_eta_and_destination(self):
        # Two 15-mile segments: first takes 30 min, second takes 15 min.
        route = RawRoute(coords=[(0, 0), (0, 0.2), (0, 0.4)], seg_miles=[15, 15],
                         seg_seconds=[1800, 900], distance_mi=30, duration_s=2700)
        out = build_checkpoints(route, T0, interval_mi=10)
        self.assertEqual([c.mile for c in out], [0, 10, 20, 30])
        self.assertEqual((out[1].eta - T0).total_seconds(), 1200)   # 10/15 of 30 min
        self.assertEqual((out[2].eta - T0).total_seconds(), 1800 + 300)
        self.assertEqual((out[-1].eta - T0).total_seconds(), 2700)
