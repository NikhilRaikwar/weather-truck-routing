import type { ForecastLookup, Heatmap, Place, Plan, Point, TripInput } from './model'

type Reading = [number | null, number | null, number | null, number | null]
type BrowserWeather = { point: Point; readings: Record<string, Reading> }
type PublicForecast = { hourly: Record<'wind_speed_10m' | 'rain' | 'showers' | 'snowfall', (number | null)[]> & { time: string[] } }
type CachedForecast = { expires: number; hourly: Map<string, Reading> }
const forecastCache = new Map<string, CachedForecast>()
const cellKey = (point: Point) => point.join(',')

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'The server is unavailable. Try again in a moment.')
  }
  return response.json() as Promise<T>
}

export function searchPlaces(query: string, signal: AbortSignal) {
  return json<{ places: Place[] }>(`/api/geocode?q=${encodeURIComponent(query)}`, { signal })
}

function tripRequest<T>(path: string, trip: TripInput, signal: AbortSignal, browserWeather?: BrowserWeather[]) {
  return json<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...trip, browser_weather: browserWeather }),
    signal,
  })
}

async function readPublicForecast(lookup: ForecastLookup[], signal: AbortSignal): Promise<BrowserWeather[]> {
  const now = Date.now()
  for (const [key, value] of forecastCache) if (value.expires <= now) forecastCache.delete(key)
  const missing = lookup.filter(({ point }) => !forecastCache.has(cellKey(point)))
  for (let index = 0; index < missing.length; index += 40) {
    const batch = missing.slice(index, index + 40)
    const params = new URLSearchParams({
      latitude: batch.map(({ point }) => point[1]).join(','),
      longitude: batch.map(({ point }) => point[0]).join(','),
      hourly: 'wind_speed_10m,rain,showers,snowfall', wind_speed_unit: 'mph', precipitation_unit: 'inch', timezone: 'GMT', forecast_days: '10',
    })
    const result = await json<PublicForecast | PublicForecast[]>(`https://api.open-meteo.com/v1/forecast?${params}`, { signal })
    const forecasts = Array.isArray(result) ? result : [result]
    if (forecasts.length !== batch.length) throw new Error('Unexpected number of forecasts.')
    for (const [position, { hourly }] of forecasts.entries()) {
      const samples = new Map<string, Reading>()
      hourly.time.forEach((hour, slot) => samples.set(hour, [hourly.wind_speed_10m[slot], hourly.rain[slot], hourly.showers[slot], hourly.snowfall[slot]]))
      forecastCache.set(cellKey(batch[position].point), { expires: now + 30 * 60_000, hourly: samples })
    }
  }
  return lookup.map(({ point, hours }) => {
    const cached = forecastCache.get(cellKey(point))
    const readings = Object.fromEntries(hours.map((hour): [string, Reading] => [hour, cached?.hourly.get(hour) ?? [null, null, null, null]]))
    return { point, readings }
  })
}

async function withForecast<T extends { forecast_lookup: ForecastLookup[] }>(path: string, trip: TripInput, signal: AbortSignal) {
  const initial = await tripRequest<T>(path, trip, signal)
  if (!initial.forecast_lookup.length) return initial
  try {
    const weather = await readPublicForecast(initial.forecast_lookup, signal)
    return await tripRequest<T>(path, trip, signal, weather)
  } catch (error) {
    if (signal.aborted) throw error
    return initial
  }
}

export const makePlan = (trip: TripInput, signal: AbortSignal) => withForecast<Plan>('/api/plan', trip, signal)
export const loadHeatmap = (trip: TripInput, signal: AbortSignal) => withForecast<Heatmap>('/api/heatmap', trip, signal)
