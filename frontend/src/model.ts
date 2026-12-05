export type Point = [number, number]
export type Risk = 0 | 1 | 2 | 3 | 4
export type Place = { label: string; lon: number; lat: number }
export type TripInput = {
  origin: Place
  destination: Place
  departure_time: string
  load_lb: number
  interval_miles: number
}

export type Checkpoint = {
  mile: number
  point: Point
  eta_utc: string
  forecast_hour_utc: string
  level: Risk | null
  drivers: { wind: Risk; rain: Risk; snow: Risk } | null
  override: string | null
  weather: { wind_mph: number; rain_in_hr: number; snow_in_hr: number } | null
}

export type Route = {
  id: string
  name: string
  distance_mi: number
  duration_s: number
  arrival_utc: string
  severe_miles: number
  high_miles: number
  no_travel_miles: number
  unknown_miles: number
  miles_by_level: number[]
  avg_risk: number | null
  max_level: Risk | null
  checkpoints: Checkpoint[]
  segments: { level: Risk | null; coordinates: Point[] }[]
}

export type Plan = {
  routes: Route[]
  warnings: string[]
  departure_utc: string
  forecast_lookup: ForecastLookup[]
  recommendation: {
    route_id: string | null
    status: 'recommended' | 'all_blocked' | 'weather_unavailable'
    reason: string
    comparisons: {
      metric: 'severe_miles' | 'high_miles' | 'avg_risk' | 'duration_s'
      label: string
      value: number
      decides: boolean
    }[]
  }
}

export type Heatmap = {
  step: number
  points: { point: Point; levels: (Risk | null)[] }[]
  hours_utc: string[]
  forecast_lookup: ForecastLookup[]
}

export type ForecastLookup = { point: Point; hours: string[] }

export const riskNames = ['Low', 'Moderate', 'High', 'Severe', 'No Travel'] as const
export const riskColors = ['#48d39b', '#f1ce66', '#fa9a53', '#ff6379', '#cc92fb'] as const
export const unknownColor = '#8a9bb1'

export function riskName(level: Risk | null) {
  return level === null ? 'Unavailable' : riskNames[level]
}

export function riskColor(level: Risk | null) {
  return level === null ? unknownColor : riskColors[level]
}

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

export const miles = (value: number) => value > 0 && value < 0.1 ? '<0.1' : numberFormat.format(value)
export const timestamp = (value: string) => timeFormat.format(new Date(value))

export function driveTime(seconds: number) {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`
}

export function localInput(date: Date) {
  const wallClockAsUtc = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return wallClockAsUtc.toISOString().slice(0, 16)
}

export function nextHour() {
  const next = new Date()
  next.setMinutes(0, 0, 0)
  next.setHours(next.getHours() + 1)
  return localInput(next)
}
