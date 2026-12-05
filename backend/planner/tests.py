import json
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import polyline
from django.core.cache import cache
from django.test import SimpleTestCase

from .geometry import Route, checkpoint_miles, checkpoint_spans
from .planning import Trip, evaluate_route
from .providers import Forecast, different, forecast_hour, get_forecast, parse_valhalla, parse_weather, snap
from .risk import Weather, classify, recommend


class RiskTests(SimpleTestCase):
    def test_exact_thresholds(self):
        for threshold, expected in [
            ((24.999, 0, 0), 0), ((25, 0, 0), 1), ((34.999, 0, 0), 1),
            ((35, 0, 0), 2), ((44.999, 0, 0), 2), ((45, 0, 0), 3),
            ((54.999, 0, 0), 3), ((55, 0, 0), 4),
            ((0, 0.0999, 0), 0), ((0, 0.10, 0), 1), ((0, 0.2499, 0), 1),
            ((0, 0.25, 0), 2), ((0, 0.4999, 0), 2), ((0, 0.50, 0), 3),
            ((0, 1.00, 0), 3), ((0, 1.0001, 0), 4),
            ((0, 0, 0.4999), 0), ((0, 0, 0.5), 1), ((0, 0, 0.9999), 1),
            ((0, 0, 1.0), 2), ((0, 0, 1.9999), 2), ((0, 0, 2.0), 3),
            ((0, 0, 3.0), 3), ((0, 0, 3.0001), 4),
        ]:
            with self.subTest(weather=threshold):
                self.assertEqual(classify(Weather(*threshold), 30_000)["level"], expected)

    def test_load_boundaries_and_strongest_hazard(self):
        for wind, rain, snow, load, expected in [
            (45, 0, 0, 30_000, 3), (45, 0, 0, 30_001, 4),
            (35, 0, 0, 40_000, 2), (35, 0, 0, 40_001, 3),
            (55, 0, 0, 1, 4), (35, 1.01, 0, 40_001, 4),
            (26, 0.51, 1.5, 45_000, 3), (30, 0, 0, 100_000, 1),
        ]:
            with self.subTest(wind=wind, load=load):
                self.assertEqual(classify(Weather(wind, rain, snow), load)["level"], expected)

    def test_recommendation_priority(self):
        first = {"id": "A", "severe_miles": 1, "high_miles": 1, "avg_risk": 1, "duration_s": 60, "no_travel_miles": 0, "unknown_miles": 0}
        for key in ("severe_miles", "high_miles", "avg_risk", "duration_s"):
            second = {**first, "id": "B", key: first[key] + 0.001}
            with self.subTest(key=key):
                result = recommend([second, first])
                self.assertEqual(result["route_id"], "A")
                self.assertEqual([item["metric"] for item in result["comparisons"] if item["decides"]], [key])
        blocked = {**first, "id": "B", "no_travel_miles": 0.01}
        unknown = {**first, "id": "C", "unknown_miles": 4}
        self.assertEqual(recommend([blocked, unknown, first])["route_id"], "A")
        self.assertIsNone(recommend([blocked])["route_id"])
        self.assertEqual(recommend([blocked])["status"], "all_blocked")
        self.assertEqual(recommend([blocked, unknown])["status"], "weather_unavailable")

    def test_earlier_recommendation_criterion_wins_when_metrics_conflict(self):
        base = {"no_travel_miles": 0, "unknown_miles": 0}
        candidates = [
            {**base, "id": "A", "severe_miles": 0, "high_miles": 15, "avg_risk": 0.8, "duration_s": 7200},
            {**base, "id": "B", "severe_miles": 0.01, "high_miles": 0, "avg_risk": 0.01, "duration_s": 3600},
        ]
        self.assertEqual(recommend(candidates)["route_id"], "A")
        candidates[1]["severe_miles"] = 0
        candidates[1]["avg_risk"] = 0.9
        self.assertEqual(recommend(candidates)["route_id"], "B")
        candidates[1]["high_miles"] = 15
        self.assertEqual(recommend(candidates)["route_id"], "A")
        candidates[1]["avg_risk"] = 0.8
        self.assertEqual(recommend(candidates)["route_id"], "B")


class SamplingTests(SimpleTestCase):
    def test_spacing_and_ownership(self):
        self.assertEqual(checkpoint_miles(120, 25), [0, 25, 50, 75, 100, 120])
        self.assertEqual(checkpoint_miles(100, 50), [0, 50, 100])
        self.assertEqual(checkpoint_miles(10.5, 10), [0, 10, 10.5])
        self.assertEqual(checkpoint_miles(3, 50), [0, 3])
        self.assertEqual(sum(end - start for start, end in checkpoint_spans(checkpoint_miles(120, 25))), 120)

    def test_at_uses_checkpoint_eta_and_mile_weight(self):
        departure = datetime(2026, 12, 5, 15, 0, tzinfo=timezone.utc)
        route = Route("Test", ((-99, 35), (-98.75, 35), (-98.5, 35)), (0, 25, 50), (0, 1800, 5400))
        forecasts = Forecast({
            (-99, 35): {"2026-12-05T15:00": Weather(20, 0, 0)},
            (-98.75, 35): {"2026-12-05T15:00": Weather(20, 0, 0), "2026-12-05T16:00": Weather(45, 0, 0)},
            (-98.5, 35): {"2026-12-05T17:00": Weather(20, 0, 0)},
        })
        result = evaluate_route(route, "A", Trip(route.points[0], route.points[-1], departure, 30_000, 25), forecasts)
        self.assertEqual(result["checkpoints"][1]["eta_utc"], "2026-12-05T15:30:00+00:00")
        self.assertEqual([item["level"] for item in result["checkpoints"]], [0, 3, 0])
        self.assertEqual(result["severe_miles"], 25)
        self.assertEqual(result["avg_risk"], 1.5)
        self.assertEqual(forecast_hour(departure + timedelta(minutes=29)), "2026-12-05T15:00")
        self.assertEqual(forecast_hour(departure + timedelta(minutes=30)), "2026-12-05T16:00")


class ProviderTests(SimpleTestCase):
    def test_distinct_city_routes_are_kept(self):
        direct = Route("Direct", ((-96.8, 32.78), (-96.8, 32.86)), (0, 5.5), (0, 600))
        nearby = Route("Parallel", ((-96.8, 32.78), (-96.805, 32.82), (-96.8, 32.86)), (0, 2.8, 5.6), (0, 300, 620))
        self.assertFalse(different(direct, direct))
        self.assertTrue(different(nearby, direct))

    def test_maneuver_time_changes_the_eta(self):
        shape = [(35, -99), (35, -98.75), (35, -98.5)]
        summary = {"length": 50, "time": 3600}
        route = parse_valhalla({"summary": summary, "legs": [{
            "shape": polyline.encode(shape, precision=6), "summary": summary, "maneuvers": [
                {"begin_shape_index": 0, "end_shape_index": 1, "time": 2700, "street_names": ["US 50"], "length": 25},
                {"begin_shape_index": 1, "end_shape_index": 2, "time": 900, "length": 25},
            ],
        }]})
        self.assertAlmostEqual(route.at(25)[1], 2700)
        self.assertEqual(route.duration, 3600)
        self.assertEqual(route.points[0], (-99, 35))

    def test_nulls_and_rainfall(self):
        result = parse_weather({"hourly": {
            "time": ["0", "1"], "wind_speed_10m": [30, None], "rain": [0.07, 0], "showers": [0.03, 0], "snowfall": [0.4, 0],
        }})
        self.assertEqual(result, {"0": Weather(30, 0.10, 0.4), "1": None})
        self.assertEqual(snap((-98.77, 35.11), 0.25), (-98.75, 35.0))

    @patch("planner.providers.weather_batch")
    def test_batch_dedupe_and_cache(self, batch):
        cache.clear()
        batch.side_effect = lambda points: {point: {} for point in points}
        points = [(float(index), 35.0) for index in range(85)]
        self.assertEqual(len(get_forecast([*points, points[0]]).locations), 85)
        self.assertEqual(sorted(len(call.args[0]) for call in batch.call_args_list), [5, 40, 40])
        get_forecast(points)
        self.assertEqual(batch.call_count, 3)


class EndpointTests(SimpleTestCase):
    def setUp(self):
        self.departure = datetime.now(timezone.utc) + timedelta(hours=1)
        self.payload = {
            "origin": {"lat": 35, "lon": -99}, "destination": {"lat": 35, "lon": -98.5},
            "departure_time": self.departure.isoformat(), "load_lb": 38_000, "interval_miles": 25,
        }
        self.route = Route("Test", ((-99, 35), (-98.5, 35)), (0, 50), (0, 3600))

    def test_rejects_invalid_inputs(self):
        for field, value in [("departure_time", "2020-01-01T12:00:00Z"), ("load_lb", True), ("interval_miles", 15)]:
            with self.subTest(field=field):
                result = self.client.post("/api/plan", {**self.payload, field: value}, content_type="application/json")
                self.assertEqual(result.status_code, 400)
                self.assertIn("error", result.json())

    @patch("planner.planning.get_forecast")
    @patch("planner.planning.get_routes")
    def test_plan_and_49_hour_corridor(self, routes, forecast):
        routes.return_value = [self.route] * 3
        series = {forecast_hour(self.departure + timedelta(hours=hour)): Weather(40, 0, 0) for hour in range(49)}
        forecast.side_effect = lambda cells: Forecast({point: series for point in cells})
        result = self.client.post("/api/plan", json.dumps(self.payload), content_type="application/json")
        self.assertEqual(result.status_code, 200)
        plan = result.json()
        self.assertEqual(len(plan["routes"]), 3)
        self.assertEqual(plan["routes"][0]["high_miles"], 50)
        self.assertEqual(plan["recommendation"]["route_id"], "A")
        result = self.client.post("/api/heatmap", json.dumps(self.payload), content_type="application/json")
        self.assertEqual(result.status_code, 200)
        heatmap = result.json()
        self.assertEqual(len(heatmap["hours_utc"]), 49)
        self.assertEqual(heatmap["points"][0]["levels"], [2] * 49)

    @patch("planner.planning.get_forecast", return_value=Forecast({}, rate_limited=True))
    @patch("planner.planning.get_routes")
    def test_public_forecast_transport_keeps_risk_in_django(self, routes, forecast):
        routes.return_value = [self.route]
        first = self.client.post("/api/plan", self.payload, content_type="application/json").json()
        self.assertIsNone(first["recommendation"]["route_id"])
        readings = [
            {"point": item["point"], "readings": {hour: [45, 0, 0, 0] for hour in item["hours"]}}
            for item in first["forecast_lookup"]
        ]
        second = self.client.post("/api/plan", {**self.payload, "browser_weather": readings}, content_type="application/json").json()
        self.assertEqual(second["routes"][0]["no_travel_miles"], 50)
        self.assertEqual(second["recommendation"]["status"], "all_blocked")
        self.assertEqual(forecast.call_count, 1)
        readings[0]["point"] = [1, 2]
        invalid = self.client.post("/api/plan", {**self.payload, "browser_weather": readings}, content_type="application/json")
        self.assertEqual(invalid.status_code, 400)
