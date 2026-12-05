from bisect import bisect_right
from dataclasses import dataclass

LEVELS = ("Low", "Moderate", "High", "Severe", "No Travel")


@dataclass(frozen=True)
class Weather:
    wind_mph: float
    rain_in_hr: float
    snow_in_hr: float


def classify(weather: Weather, load_lb: int) -> dict:
    wind = bisect_right((25, 35, 45, 55), weather.wind_mph)
    rain = 4 if weather.rain_in_hr > 1 else bisect_right((0.10, 0.25, 0.50), weather.rain_in_hr)
    snow = 4 if weather.snow_in_hr > 3 else bisect_right((0.5, 1.0, 2.0), weather.snow_in_hr)
    level = max(wind, rain, snow)
    override = None
    if wind == 3 and load_lb > 30_000:
        level = 4
        override = "Wind 45–54 mph with a load over 30,000 lb"
    elif wind == 2 and load_lb > 40_000:
        level = max(level, 3)
        override = "Wind 35–44 mph with a load over 40,000 lb"
    return {"level": level, "drivers": {"wind": wind, "rain": rain, "snow": snow}, "override": override}


def recommend(routes: list[dict]) -> dict:
    criteria = (
        ("severe_miles", "Severe miles"),
        ("high_miles", "High miles"),
        ("avg_risk", "average risk"),
        ("duration_s", "drive time"),
    )
    eligible = [route for route in routes if route["no_travel_miles"] == 0 and route["unknown_miles"] == 0]
    eligible.sort(key=lambda route: tuple(route[key] for key, _ in criteria))
    if not eligible:
        all_blocked = all(route["no_travel_miles"] > 0 for route in routes)
        return {
            "route_id": None,
            "status": "all_blocked" if all_blocked else "weather_unavailable",
            "reason": (
                "Every returned route has No Travel exposure."
                if all_blocked else "Every returned route has No Travel exposure or missing forecast data."
            ),
            "comparisons": [],
        }

    winner = eligible[0]
    contenders = eligible
    comparisons = []
    for key, label in criteria:
        best = winner[key]
        remaining = [route for route in contenders if route[key] == best]
        comparisons.append({"metric": key, "label": label, "value": best, "decides": len(remaining) < len(contenders) and len(remaining) == 1})
        contenders = remaining
    deciding = next((item for item in comparisons if item["decides"]), None)
    if len(eligible) == 1:
        reason = "Only returned route with complete forecast coverage and zero No Travel miles."
    elif deciding:
        reason = f"Best {deciding['label']} among the routes still tied at that step."
    else:
        reason = "The leading routes tie on all four criteria."
    return {"route_id": winner["id"], "status": "recommended", "reason": reason, "comparisons": comparisons}
