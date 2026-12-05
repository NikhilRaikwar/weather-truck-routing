import json
import logging
import os
from hashlib import sha256
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from itertools import pairwise
from math import cos, isfinite, radians
from threading import Lock
from time import sleep
from urllib.parse import urlsplit

import polyline
import requests
from django.core.cache import cache

from .geometry import Point, Route, cumulative, distance
from .risk import Weather

logger = logging.getLogger(__name__)
HEADERS = {"User-Agent": "WeatherTruckRouting/1.0", "X-Client-Id": "weather-aware-truck-routing-assessment"}
WEATHER_TTL = 1800
ROUTE_TTL = 21600
WEATHER_FETCH = Lock()
PUBLIC_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"


class UpstreamError(Exception):
    def __init__(self, message="Upstream request failed", status=None, retry_after=None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


class NoRoute(Exception):
    pass


def upstream_json(url, *, params, timeout=12):
    for attempt in range(2):
        try:
            response = requests.get(url, params=params, headers=HEADERS, timeout=(4, timeout))
            if attempt == 0 and response.status_code in (500, 502, 503, 504):
                sleep(0.35)
                continue
            response.raise_for_status()
            return response.json()
        except requests.HTTPError as error:
            logger.warning("Provider %s responded with HTTP %s", urlsplit(url).hostname, error.response.status_code)
            if error.response.status_code == 400:
                try:
                    if error.response.json().get("error_code") in (154, 170, 171, 442):
                        raise NoRoute from error
                except ValueError:
                    pass
            raise UpstreamError(status=error.response.status_code, retry_after=error.response.headers.get("Retry-After")) from error
        except (requests.ConnectionError, requests.Timeout) as error:
            if attempt == 1:
                logger.warning("Provider %s failed with %s", urlsplit(url).hostname, type(error).__name__)
                raise UpstreamError from error
            sleep(0.35)
        except ValueError as error:
            raise UpstreamError from error


def geocode_places(query):
    key = "geocode:" + sha256(query.casefold().encode()).hexdigest()
    cached = cache.get(key)
    if cached is not None:
        return cached
    payload = upstream_json(
        os.getenv("PHOTON_URL", "https://photon.komoot.io/api/"),
        params={"q": query, "limit": 6, "lang": "en", "lat": 39.8, "lon": -98.6},
        timeout=7,
    )
    places = []
    seen = set()
    for feature in payload.get("features", []):
        props = feature["properties"]
        street = " ".join(filter(None, (props.get("housenumber"), props.get("street"))))
        parts = dict.fromkeys(filter(None, (props.get("name") or street, props.get("city"), props.get("state"), props.get("country"))))
        label = ", ".join(parts)
        coordinate = feature["geometry"]["coordinates"]
        if not label or label in seen or len(coordinate) != 2:
            continue
        seen.add(label)
        places.append({"label": label, "lon": coordinate[0], "lat": coordinate[1]})
    cache.set(key, places, 86400)
    return places


def parse_valhalla(trip: dict) -> Route:
    points = []
    distances = []
    times = []
    roads = Counter()
    for leg in trip["legs"]:
        shape = [(lon, lat) for lat, lon in polyline.decode(leg["shape"], precision=6)]
        if len(shape) < 2:
            raise ValueError("Empty routing leg")
        steps = [distance(a, b) for a, b in pairwise(shape)]
        shape_miles = sum(steps)
        if shape_miles == 0:
            raise ValueError("Zero-length routing leg")
        scale = float(leg["summary"]["length"]) / shape_miles
        step_miles = [value * scale for value in steps]
        step_times = [None] * len(steps)
        for maneuver in leg.get("maneuvers", []):
            start, end = maneuver["begin_shape_index"], maneuver["end_shape_index"]
            if not 0 <= start < end <= len(steps):
                continue
            length = sum(steps[start:end])
            if length:
                duration = float(maneuver["time"])
                step_times[start:end] = [duration * value / length for value in steps[start:end]]
            names = maneuver.get("street_names", [])
            if names:
                road = next((name for name in names if name.startswith(("I ", "I-", "US ", "US-"))), names[0])
                roads[road] += float(maneuver.get("length", 0))
        leg_seconds = float(leg["summary"]["time"])
        points.extend(shape if not points else shape[1:])
        distances.extend(step_miles)
        times.extend(value if value is not None else leg_seconds * miles / shape_miles for value, miles in zip(step_times, steps))
    duration = float(trip["summary"]["time"])
    length = float(trip["summary"]["length"])
    total_time, total_length = sum(times), sum(distances)
    if min(total_time, total_length, duration, length) <= 0:
        raise ValueError("Empty route")
    return Route(
        " · ".join(road for road, _ in roads.most_common(2)) or "Truck route",
        tuple(points),
        (*cumulative(value * length / total_length for value in distances)[:-1], length),
        (*cumulative(value * duration / total_time for value in times)[:-1], duration),
    )


def valhalla(origin: Point, destination: Point, via: Point | None = None):
    locations = [{"lat": lat, "lon": lon} for lon, lat in (origin, destination)]
    if via:
        locations.insert(1, {"lat": via[1], "lon": via[0], "type": "through"})
    payload = {
        "locations": locations,
        "costing": "truck",
        "units": "miles",
        "directions_type": "maneuvers",
        "alternates": 0 if via else 2,
    }
    result = upstream_json(
        os.getenv("VALHALLA_URL", "https://valhalla1.openstreetmap.de/route"),
        params={"json": json.dumps(payload, separators=(",", ":"))},
        timeout=18,
    )
    try:
        return [parse_valhalla(trip) for trip in [result["trip"], *(item["trip"] for item in result.get("alternates", []))]]
    except (KeyError, IndexError, TypeError, ValueError) as error:
        raise UpstreamError from error


def different(candidate: Route, other: Route) -> bool:
    samples = [candidate.at(candidate.length * index / 80)[0] for index in range(81)]
    reference_count = min(2400, max(80, round(other.length * 3)))
    reference = [other.at(other.length * index / reference_count)[0] for index in range(reference_count + 1)]
    # A grid lookup keeps the proximity check linear even on long trips.
    # Use a city-scale grid for short trips so nearby parallel streets stay distinct.
    size = max(0.025, min(0.40, other.length / reference_count * 1.6))
    lat_scale = 69
    lon_scale = max(1, 69 * cos(radians(other.points[0][1])))
    occupied = {(round(lon * lon_scale / size), round(lat * lat_scale / size)) for lon, lat in reference}
    overlap = 0
    for lon, lat in samples:
        x, y = round(lon * lon_scale / size), round(lat * lat_scale / size)
        overlap += any((x + dx, y + dy) in occupied for dx in (-1, 0, 1) for dy in (-1, 0, 1))
    return overlap / len(samples) < 0.98


def get_routes(origin: Point, destination: Point) -> list[Route]:
    key = "routes:v1:" + ":".join(map(str, (*origin, *destination)))
    cached = cache.get(key)
    if cached is not None:
        return cached
    candidates = valhalla(origin, destination)
    routes = []
    for candidate in candidates:
        if all(different(candidate, other) for other in routes):
            routes.append(candidate)
    if len(routes) < 3 and routes[0].length >= 5:
        main = routes[0]
        midpoint, _ = main.at(main.length * 0.5)
        lon_scale = max(1, 69 * cos(radians(midpoint[1])))
        east, north = (destination[0] - origin[0]) * lon_scale, (destination[1] - origin[1]) * 69
        span = (east**2 + north**2) ** 0.5
        if span:
            offset = min(45, main.length * 0.12)
            for side in (1, -1):
                waypoint = (midpoint[0] - side * north / span * offset / lon_scale, midpoint[1] + side * east / span * offset / 69)
                try:
                    candidate = valhalla(origin, destination, waypoint)[0]
                except (NoRoute, UpstreamError):
                    continue
                if candidate.duration <= main.duration * 1.5 and all(different(candidate, other) for other in routes):
                    routes.append(candidate)
                if len(routes) == 3:
                    break
    routes = sorted(routes, key=lambda route: route.duration)[:3]
    cache.set(key, routes, ROUTE_TTL if len(routes) == 3 else 300)
    return routes


WeatherSeries = dict[str, Weather | None]


@dataclass(frozen=True)
class Forecast:
    locations: dict[Point, WeatherSeries]
    rate_limited: bool = False

    def at(self, point: Point, time: datetime) -> tuple[str, Weather | None]:
        hour = forecast_hour(time)
        return hour, self.locations.get(point, {}).get(hour)


def snap(point: Point, step: float) -> Point:
    return tuple(round(round(value / step) * step, 5) for value in point)


def forecast_hour(time: datetime) -> str:
    rounded = (time.astimezone(timezone.utc) + timedelta(minutes=30)).replace(minute=0, second=0, microsecond=0)
    return rounded.strftime("%Y-%m-%dT%H:%M")


def weather_reading(wind, rain, showers, snow):
    if not all(type(value) in (int, float) and 0 <= value <= 1000 and isfinite(value) for value in (wind, rain, showers, snow)):
        return None
    return Weather(wind, float(Decimal(str(rain)) + Decimal(str(showers))), snow)


def parse_weather(payload: dict) -> WeatherSeries:
    hourly = payload["hourly"]
    return {
        hour: weather_reading(wind, rain, showers, snow)
        for hour, wind, rain, showers, snow in zip(
            hourly["time"], hourly["wind_speed_10m"], hourly["rain"], hourly["showers"], hourly["snowfall"], strict=True
        )
    }


def weather_batch(points: list[Point]):
    api_key = os.getenv("OPEN_METEO_API_KEY")
    default_url = "https://customer-api.open-meteo.com/v1/forecast" if api_key else PUBLIC_FORECAST_URL
    params = {
        "latitude": ",".join(str(lat) for _, lat in points),
        "longitude": ",".join(str(lon) for lon, _ in points),
        "hourly": "wind_speed_10m,rain,showers,snowfall",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "GMT",
        "forecast_days": 10,
    }
    if api_key:
        params["apikey"] = api_key
    payload = upstream_json(os.getenv("OPEN_METEO_URL", default_url), params=params)
    responses = payload if isinstance(payload, list) else [payload]
    if len(responses) != len(points):
        raise UpstreamError("Unexpected forecast count")
    forecasts = {}
    for point, response in zip(points, responses):
        try:
            forecasts[point] = parse_weather(response)
        except (KeyError, ValueError, TypeError):
            logger.warning("Invalid weather data for a forecast cell")
    return forecasts


def get_forecast(points) -> Forecast:
    keys = {f"weather:v1:{lon}:{lat}": (lon, lat) for lon, lat in points}
    # The public Open-Meteo tier allows one concurrent request per IP.
    with WEATHER_FETCH:
        cached = cache.get_many(keys)
        forecasts = {keys[key]: value for key, value in cached.items()}
        missing = [point for key, point in keys.items() if key not in cached]
        use_public = not os.getenv("OPEN_METEO_API_KEY") and os.getenv("OPEN_METEO_URL", PUBLIC_FORECAST_URL) == PUBLIC_FORECAST_URL
        if missing and use_public and cache.get("weather:public-rate-limited"):
            return Forecast(forecasts, rate_limited=True)
        for index in range(0, len(missing), 40):
            try:
                fetched = weather_batch(missing[index:index + 40])
            except UpstreamError as error:
                logger.warning("A forecast batch failed")
                if error.status == 429:
                    if use_public:
                        retry_after = int(error.retry_after) if error.retry_after and error.retry_after.isdecimal() else 300
                        cache.set("weather:public-rate-limited", True, max(60, retry_after))
                        return Forecast(forecasts, rate_limited=True)
                    break
                continue
            cache.set_many({f"weather:v1:{lon}:{lat}": value for (lon, lat), value in fetched.items()}, WEATHER_TTL)
            forecasts.update(fetched)
    return Forecast(forecasts)
