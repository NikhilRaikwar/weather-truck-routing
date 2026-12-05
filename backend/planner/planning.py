from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from math import ceil

from .geometry import Point, Route, checkpoint_miles, checkpoint_spans, distance, simplify
from .providers import Forecast, forecast_hour, get_forecast, get_routes, snap, weather_reading
from .risk import classify, recommend

CHECKPOINT_GRID = 0.25
CORRIDOR_LIMIT = 220


@dataclass(frozen=True)
class Trip:
    origin: Point
    destination: Point
    departure: datetime
    load_lb: int
    interval: int


def evaluate_route(route: Route, route_id: str, trip: Trip, forecast: Forecast) -> dict:
    miles = checkpoint_miles(route.length, trip.interval)
    by_level = [0.0] * 5
    unknown = 0.0
    checkpoints = []
    bands = []
    for mile, (start, end) in zip(miles, checkpoint_spans(miles), strict=True):
        point, seconds = route.at(mile)
        eta = trip.departure + timedelta(seconds=seconds)
        hour, weather = forecast.at(snap(point, CHECKPOINT_GRID), eta)
        result = classify(weather, trip.load_lb) if weather is not None else {"level": None, "drivers": None, "override": None}
        level = result["level"]
        if level is None:
            unknown += end - start
        else:
            by_level[level] += end - start
        checkpoints.append({
            "mile": mile,
            "point": point,
            "eta_utc": eta.isoformat(),
            "forecast_hour_utc": f"{hour}:00Z",
            "weather": asdict(weather) if weather is not None else None,
            **result,
        })
        # Merge neighbors of the same color before simplifying each section.
        if bands and bands[-1][2] == level:
            bands[-1] = (bands[-1][0], end, level)
        else:
            bands.append((start, end, level))

    covered = sum(by_level)
    return {
        "id": route_id,
        "name": route.name,
        "distance_mi": route.length,
        "duration_s": route.duration,
        "arrival_utc": (trip.departure + timedelta(seconds=route.duration)).isoformat(),
        "severe_miles": by_level[3],
        "high_miles": by_level[2],
        "no_travel_miles": by_level[4],
        "unknown_miles": unknown,
        "miles_by_level": by_level,
        "avg_risk": sum(level * length for level, length in enumerate(by_level)) / covered if covered else None,
        "max_level": max((level for level, length in enumerate(by_level) if length > 0), default=None),
        "checkpoints": checkpoints,
        "segments": [{"level": level, "coordinates": simplify(route.section(start, end))} for start, end, level in bands],
    }


def forecast_inputs(needed: dict, submitted: list | None):
    if submitted is None:
        forecast = get_forecast(needed)
        lookup = [
            {"point": point, "hours": sorted(set(hours) - forecast.locations.get(point, {}).keys())}
            for point, hours in needed.items() if set(hours) - forecast.locations.get(point, {}).keys()
        ] if forecast.rate_limited else []
        return forecast, lookup

    # Browser-supplied data is limited to this request and never enters the shared forecast cache.
    values = {}
    for entry in submitted:
        if not isinstance(entry, dict):
            raise ValueError("Invalid browser forecast entry.")
        coordinates = entry.get("point")
        readings = entry.get("readings")
        if not isinstance(coordinates, list) or len(coordinates) != 2 or any(type(value) not in (int, float) for value in coordinates) or not isinstance(readings, dict):
            raise ValueError("Invalid browser forecast coordinates or readings.")
        point = tuple(coordinates)
        if point not in needed or point in values:
            raise ValueError("Browser forecast must match the requested trip cells.")
        series = {}
        for hour, reading in readings.items():
            if hour not in needed[point] or not isinstance(reading, list) or len(reading) != 4:
                raise ValueError("Browser forecast must match the requested forecast hours.")
            series[hour] = weather_reading(*reading)
        values[point] = series

    # A rate-limited backend may already have part of the trip in its cell cache.
    remainder = {point for point, hours in needed.items() if set(hours) - values.get(point, {}).keys()}
    available = get_forecast(remainder).locations if remainder else {}
    for point, series in values.items():
        available[point] = {**available.get(point, {}), **series}
    return Forecast(available), []


def plan_trip(trip: Trip, browser_weather=None) -> dict:
    routes = get_routes(trip.origin, trip.destination)
    needed = defaultdict(set)
    for route in routes:
        for mile in checkpoint_miles(route.length, trip.interval):
            point, seconds = route.at(mile)
            needed[snap(point, CHECKPOINT_GRID)].add(forecast_hour(trip.departure + timedelta(seconds=seconds)))
    forecast, lookup = forecast_inputs(needed, browser_weather)
    evaluated = [evaluate_route(route, chr(65 + index), trip, forecast) for index, route in enumerate(routes)]
    warnings = []
    if len(routes) < 3:
        warnings.append(f"Valhalla returned {len(routes)} distinct truck route{'s' if len(routes) != 1 else ''} for this trip.")
    if any(route["unknown_miles"] > 0 for route in evaluated):
        warnings.append("Some checkpoints have no forecast for their ETA. Those routes are ineligible for recommendation.")
    return {"routes": evaluated, "recommendation": recommend(evaluated), "warnings": warnings,
            "departure_utc": trip.departure.isoformat(), "forecast_lookup": lookup}


def corridor_grid(routes: list[Route]) -> tuple[float, list[Point]]:
    step = 0.25 if max(route.length for route in routes) < 160 else 0.5
    while True:
        cells = set()
        for route in routes:
            count = max(1, ceil(route.length / (step * 22)))
            for index in range(count + 1):
                point, _ = route.at(index * route.length / count)
                lon, lat = snap(point, step)
                radius = max(step * 48, 18)
                # Include the nearest grid point and its neighbors within the corridor.
                cells.add((lon, lat))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        sample = (round(lon + dx * step, 5), round(lat + dy * step, 5))
                        if distance(point, sample) <= radius:
                            cells.add(sample)
        if len(cells) <= CORRIDOR_LIMIT:
            return step, sorted(cells)
        step += 0.25


def corridor_forecast(trip: Trip, browser_weather=None) -> dict:
    routes = get_routes(trip.origin, trip.destination)
    step, cells = corridor_grid(routes)
    hours = [trip.departure + timedelta(hours=hour) for hour in range(49)]
    keys = {forecast_hour(hour) for hour in hours}
    forecast, lookup = forecast_inputs(dict.fromkeys(cells, keys), browser_weather)
    points = []
    for cell in cells:
        weather_by_hour = [forecast.at(cell, hour)[1] for hour in hours]
        levels = [classify(weather, trip.load_lb)["level"] if weather is not None else None for weather in weather_by_hour]
        points.append({"point": cell, "levels": levels})
    return {"step": step, "points": points, "hours_utc": [hour.isoformat() for hour in hours], "forecast_lookup": lookup}
