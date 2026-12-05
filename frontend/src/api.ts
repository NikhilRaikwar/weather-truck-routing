import type { Heatmap, Place, Plan, TripInput } from './model'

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

function tripRequest<T>(path: string, trip: TripInput, signal: AbortSignal) {
  return json<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(trip),
    signal,
  })
}

export const makePlan = (trip: TripInput, signal: AbortSignal) => tripRequest<Plan>('/api/plan', trip, signal)
export const loadHeatmap = (trip: TripInput, signal: AbortSignal) => tripRequest<Heatmap>('/api/heatmap', trip, signal)
