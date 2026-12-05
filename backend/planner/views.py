import json
from datetime import datetime, timedelta, timezone

from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.http import FileResponse, HttpResponse, JsonResponse
from django.views.decorators.http import require_GET, require_POST

from .planning import Trip, corridor_forecast, plan_trip
from .providers import NoRoute, UpstreamError, geocode_places


def problem(message, status):
    return JsonResponse({"error": message}, status=status)


@require_GET
def index(request):
    path = settings.ROOT / "frontend" / "dist" / "index.html"
    if path.is_file():
        response = FileResponse(path.open("rb"), content_type="text/html; charset=utf-8")
        response["Cache-Control"] = "no-cache"
        return response
    return HttpResponse("Start Vite for local development or build the frontend first.", status=503)


@require_GET
def health(request):
    return JsonResponse({"status": "ok"})


@require_GET
def geocode(request):
    query = request.GET.get("q", "").strip()
    if len(query) < 3:
        return JsonResponse({"places": []})
    if len(query) > 120:
        return problem("Enter a place name under 120 characters.", 400)
    try:
        return JsonResponse({"places": geocode_places(query)})
    except (UpstreamError, KeyError, TypeError):
        return problem("Place search is temporarily unavailable. Try again.", 502)


def place(payload, field):
    value = payload.get(field)
    if isinstance(value, dict):
        lon, lat = value.get("lon"), value.get("lat")
        if (
            type(lon) in (int, float) and type(lat) in (int, float)
            and -180 <= lon <= 180 and -85 <= lat <= 85
        ):
            return (float(lon), float(lat))
    raise ValueError(f"Select a valid {field} from the search results.")


def parse_trip(body, now=None):
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeError) as error:
        raise ValueError("Send a valid JSON trip.") from error
    if not isinstance(payload, dict):
        raise ValueError("Send a valid JSON trip.")
    origin, destination = place(payload, "origin"), place(payload, "destination")
    if origin == destination:
        raise ValueError("Origin and destination must be different.")
    timestamp = payload.get("departure_time")
    try:
        departure = datetime.fromisoformat(timestamp) if isinstance(timestamp, str) else None
    except ValueError as error:
        raise ValueError("Enter a valid departure date and time.") from error
    if departure is None or departure.utcoffset() is None:
        raise ValueError("Enter a departure time with a time zone.")
    departure = departure.astimezone(timezone.utc)
    now = now or datetime.now(timezone.utc)
    if not now - timedelta(minutes=1) <= departure <= now + timedelta(days=7):
        raise ValueError("Choose a departure from now through the next 7 days.")
    load = payload.get("load_lb")
    if type(load) is not int or not 1 <= load <= 200_000:
        raise ValueError("Enter a whole-number load weight from 1 to 200,000 lb.")
    interval = payload.get("interval_miles")
    if type(interval) is not int or interval not in (10, 25, 50):
        raise ValueError("Choose a checkpoint interval of 10, 25, or 50 miles.")
    browser_weather = payload.get("browser_weather")
    if browser_weather is not None and (not isinstance(browser_weather, list) or len(browser_weather) > 320):
        raise ValueError("Invalid browser forecast payload.")
    return Trip(origin, destination, departure, load, interval), browser_weather


def trip_response(request, operation):
    if request.content_type != "application/json":
        return problem("Use application/json for a trip request.", 415)
    try:
        trip, browser_weather = parse_trip(request.body)
        response = JsonResponse(operation(trip, browser_weather))
        response["Cache-Control"] = "no-store"
        return response
    except RequestDataTooBig:
        return problem("The forecast payload exceeds the request size limit.", 413)
    except (ValueError, OverflowError) as error:
        return problem(str(error), 400)
    except NoRoute:
        return problem("No truck route was available. Try closer locations or a different pair.", 422)
    except UpstreamError:
        return problem("The truck routing service is temporarily unavailable. Try again.", 502)


@require_POST
def plan(request):
    return trip_response(request, plan_trip)


@require_POST
def heatmap(request):
    return trip_response(request, corridor_forecast)
