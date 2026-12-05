# Weather-Aware Truck Routing

Compare truck routes using forecast wind, rain and snow at the time the truck is expected to reach each checkpoint. The planner shows route exposure, explains the recommendation and lets you scrub a 48-hour risk forecast along the trip corridor.

[Open the hosted planner](https://weather-truck-routing-xyso.onrender.com)

For a first run, use the Dallas → Denver defaults and select **Generate Routes**. Select a comparison row to highlight that route, or click a route letter on the map to open its summary. Click a checkpoint on the map or choose one from the route summary to see its ETA and forecast values.

![Planner showing three Dallas-to-Denver routes and the corridor forecast](docs/planner.png)

## Run locally

Requires Python 3.13 and Node.js 22.18 or newer. From the project root:

```sh
python -m venv .venv
# Windows PowerShell
.venv\Scripts\Activate.ps1
# macOS or Linux
# source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python backend/manage.py runserver
```

In a second terminal:

```sh
cd frontend
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api` to Django on port 8000. The default providers require no keys for local assessment use.

## How the planner works

1. **Routing.** Django requests two alternatives plus the primary route from Valhalla using its truck profile. If a trip of at least five miles has too few distinct candidates, it tries up to two truck routes with a midpoint waypoint. If fewer than three distinct truck routes are available, the app shows the available routes and reports the count. Load is cargo weight for the risk rules. Valhalla applies its default truck profile and road restrictions.
2. **Checkpoints and ETAs.** The app samples the origin, each full interval of 10, 25 or 50 miles along the shape, and the destination. It distributes each maneuver's estimated time over its geometry and interpolates between vertices. Checkpoints use the closest UTC forecast hour to their own ETA, with half hours rounded forward. The UI displays dates in the browser's time zone.
3. **Forecast.** Open-Meteo requests use mph and inches with UTC timestamps. Rain is hourly rain plus showers. Snow uses hourly snowfall depth. Wind uses sustained 10 m wind speed. A 0.25° forecast grid, sequential batches of up to 40 cells and a 30-minute cell cache reduce duplicate weather requests. If the public API rate-limits the hosted server, the server pauses its own requests and lists the needed cells and hours. The browser requests those readings directly from Open-Meteo. Django still validates the readings and computes every score. Browser-supplied readings stay scoped to the trip request. Departure may be up to seven days ahead. The app marks any uncovered ETA or corridor hour unavailable.
4. **Recommendation.** Each checkpoint owns the road between its neighboring midpoints. Exposure lengths sum to the route distance. The score is the distance-weighted mean on a 0–4 scale. Routes with missing forecast coverage or any `No Travel` exposure are ineligible. Eligible routes rank by **Severe miles → High miles → average risk → drive time**. A complete tie keeps provider display order. Calculations use full precision.
5. **Corridor.** The map uses one MapLibre instance. Routes and checkpoint dots use GeoJSON layers. The heatmap preloads 49 hourly snapshots from departure and draws a bounded, interpolated raster on the same map. Grid weights are cached in the browser. Slider changes redraw the raster locally through `requestAnimationFrame` with zero API calls. Checkpoint forecasts stay tied to their ETAs.

### Risk thresholds

| Condition | Low | Moderate | High | Severe | No Travel |
| --- | --- | --- | --- | --- | --- |
| Wind, mph | <25 | 25 to <35 | 35 to <45 | 45 to <55 | ≥55 |
| Rain, in/hr | <0.10 | 0.10 to <0.25 | 0.25 to <0.50 | 0.50 to 1.00 | >1.00 |
| Snow, in/hr | <0.5 | 0.5 to <1.0 | 1.0 to <2.0 | 2.0 to 3.0 | >3.0 |

The highest of wind, rain and snow sets the base risk. At **45 to <55 mph** with a load **over 30,000 lb**, risk becomes `No Travel`. At **35 to <45 mph** with a load **over 40,000 lb**, risk is at least `Severe`. At **55 mph** or higher the result is `No Travel` for all loads. Exactly 30,000 and 40,000 lb stay in their base bands. Missing readings are unavailable rather than zero. If no route qualifies, the planner shows the reason and keeps the comparison visible.

### API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Service health |
| `GET /api/geocode?q=Dallas` | Place suggestions with coordinates |
| `POST /api/plan` | Routes, checkpoints, metrics and recommendation |
| `POST /api/heatmap` | Shared grid with one risk value per point per forecast hour |

Both POST endpoints take this shape. Set `departure_time` to a future ISO 8601 timestamp with a UTC offset.

```json
{
  "origin": {"lat": 32.7767, "lon": -96.797},
  "destination": {"lat": 39.7392, "lon": -104.9903},
  "departure_time": "2026-12-05T16:00:00Z",
  "load_lb": 38000,
  "interval_miles": 25
}
```

## Verify and deploy

```sh
python backend/manage.py test planner -v 2
cd frontend
npm run build
```

The tests cover boundary values and load overrides, the four recommendation criteria, waypoint ETA sampling, routing response parsing, forecast batching/cache and the plan/heatmap endpoints. The frontend build includes TypeScript validation.

On the hosted app, a Chrome smoke test returned three Dallas → Denver truck routes and 107 checkpoints at 25 mi spacing. The planner loaded in 6.5 seconds, then loaded all 49 hours across 99 corridor cells in 2.0 more seconds. The raster changed on a forecast hour with different conditions. Seven slider changes made zero network requests. The run also verified place search with keyboard selection, checkpoint ETA and weather details, and layouts at 375, 768, 1280 and 1440 px. These timings are from one live run and depend on the providers and the free host's startup time.

The root Dockerfile builds React and serves the static build and JSON endpoints from one Django service. Import `render.yaml` as a [Render Blueprint](https://render.com/docs/blueprint-spec) to provision the free web service. Set `DJANGO_SECRET_KEY` when deploying directly, and `ALLOWED_HOSTS` for custom domains. Render's generated hostname is added automatically. After deployment, check `/api/health` and generate the default trip. Render's free service may take about a minute to wake after a period of inactivity.

Provider overrides are `VALHALLA_URL`, `PHOTON_URL`, `OPEN_METEO_URL`, `OPEN_METEO_API_KEY` and the build-time `VITE_MAP_STYLE_URL`. The public Valhalla service has trip-length and fair-use limits. Forecasts use Open-Meteo's public non-commercial tier unless a customer key is configured. Routing times are estimates. The app applies the assessment thresholds to sampled forecast cells and does not incorporate live road closures or truck dimensions supplied by a driver.

Sources and attribution: [Valhalla](https://valhalla.github.io/valhalla/) · [Photon](https://github.com/komoot/photon) · [Open-Meteo](https://open-meteo.com/en/docs) · [CARTO](https://carto.com/attributions) · [OpenStreetMap](https://www.openstreetmap.org/copyright).

[Walkthrough outline](docs/walkthrough.md)
