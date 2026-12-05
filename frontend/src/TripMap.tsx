import { Cloud, Crosshair, Layers3, Map as MapIcon, Minus, Plus } from 'lucide-react'
import { LngLatBounds, Map as MapLibreMap, Marker, Popup, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { CanvasSource, ExpressionSpecification, GeoJSONSource, Map as MapInstance } from 'maplibre-gl'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { memo, useEffect, useRef, useState } from 'react'
import { makeCorridor } from './corridor'
import { driveTime, miles, riskColor, riskColors, riskName, riskNames, timestamp, unknownColor } from './model'
import type { Checkpoint, Heatmap, Plan, Point, Risk, Route } from './model'

const mapStyle = import.meta.env.VITE_MAP_STYLE_URL || 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] }
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
setWorkerUrl(workerUrl)

export type CheckpointSelection = { route: Route; checkpoint: Checkpoint }

function feature(geometry: Geometry, properties: Record<string, string | number>): Feature {
  return { type: 'Feature', geometry, properties }
}

function addTripLayers(map: MapInstance) {
  for (const id of ['route-lines', 'checkpoints', 'endpoints']) map.addSource(id, { type: 'geojson', data: empty })
  const color: ExpressionSpecification = ['match', ['get', 'risk'], 0, riskColors[0], 1, riskColors[1], 2, riskColors[2], 3, riskColors[3], 4, riskColors[4], unknownColor]
  const lineLayout = { 'line-cap': 'round', 'line-join': 'round' } as const
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route-lines', layout: lineLayout,
    paint: { 'line-color': '#0b111a', 'line-width': 7, 'line-opacity': 0.95 } })
  map.addLayer({ id: 'route-risk', type: 'line', source: 'route-lines', layout: lineLayout,
    paint: { 'line-color': color, 'line-width': 4 } })
  map.addLayer({ id: 'route-selected', type: 'line', source: 'route-lines', layout: lineLayout,
    filter: ['==', ['get', 'route'], ''], paint: { 'line-color': color, 'line-width': 5 } })
  map.addLayer({ id: 'checkpoint-dots', type: 'circle', source: 'checkpoints',
    paint: { 'circle-color': color, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 3, 9, 5.5],
      'circle-stroke-width': 1.4, 'circle-stroke-color': '#0b111a' } })
  map.addLayer({ id: 'endpoint-dots', type: 'circle', source: 'endpoints',
    paint: { 'circle-color': '#eaf2ff', 'circle-radius': 7, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#609fff' } })
}

function setFeatures(map: MapInstance, id: string, features: Feature[]) {
  map.getSource<GeoJSONSource>(id)?.setData({ type: 'FeatureCollection', features })
}

function fitPlan(map: MapInstance, plan: Plan | null) {
  if (!plan?.routes.length) return
  const bounds = new LngLatBounds()
  for (const route of plan.routes) for (const segment of route.segments) {
    for (const point of segment.coordinates) bounds.extend(point)
  }
  map.fitBounds(bounds, { padding: { top: 48, right: 66, bottom: 102, left: 52 }, maxZoom: 12, duration: reducedMotion() ? 0 : 520 })
}

function popupContent(title: string, level: Risk | null, values: [string, string][], className: string, note?: string) {
  const content = document.createElement('div')
  content.className = className
  const heading = document.createElement('strong')
  heading.textContent = title
  const badge = document.createElement('span')
  badge.className = 'popup-risk'
  badge.style.color = riskColor(level)
  badge.textContent = riskName(level)
  content.append(heading, badge)
  const details = document.createElement('dl')
  for (const [name, value] of values) {
    const label = document.createElement('dt')
    const text = document.createElement('dd')
    label.textContent = name
    text.textContent = value
    details.append(label, text)
  }
  content.append(details)
  if (note) {
    const explanation = document.createElement('p')
    explanation.textContent = note
    content.append(explanation)
  }
  return content
}

function checkpointContent({ route, checkpoint }: CheckpointSelection) {
  const values: [string, string][] = [
    ['Checkpoint ETA', timestamp(checkpoint.eta_utc)],
    ['Forecast hour', timestamp(checkpoint.forecast_hour_utc)],
  ]
  if (checkpoint.weather) {
    const { wind_mph, rain_in_hr, snow_in_hr } = checkpoint.weather
    values.push(['Wind', `${wind_mph} mph`], ['Rain', `${rain_in_hr.toFixed(2)} in/hr`], ['Snow', `${snow_in_hr.toFixed(2)} in/hr`])
  } else {
    values.push(['Weather', 'Forecast unavailable'])
  }
  return popupContent(`Route ${route.id} · Mile ${miles(checkpoint.mile)}`, checkpoint.level, values, 'map-popup checkpoint-popup', checkpoint.override ?? undefined)
}

function routeContent(route: Route) {
  const values: [string, string][] = [
    ['Distance', `${miles(route.distance_mi)} mi`],
    ['Drive time', driveTime(route.duration_s)],
    ['Arrival ETA', timestamp(route.arrival_utc)],
    ['Severe miles', `${miles(route.severe_miles)} mi`],
    ['High miles', `${miles(route.high_miles)} mi`],
    ['Average risk', route.avg_risk === null ? 'Unavailable' : `${route.avg_risk.toFixed(2)} / 4`],
  ]
  if (route.no_travel_miles > 0) values.push(['No Travel miles', `${miles(route.no_travel_miles)} mi`])
  if (route.unknown_miles > 0) values.push(['Uncovered miles', `${miles(route.unknown_miles)} mi`])
  return popupContent(`Route ${route.id} · ${route.name}`, route.max_level, values, 'map-popup route-map-popup')
}

function ForecastSlider({ heatmap, loading, error, onHour }: {
  heatmap: Heatmap | null; loading: boolean; error: string; onHour: (hour: number) => void
}) {
  const [hour, setHour] = useState(0)
  const available = Boolean(heatmap?.points.some(({ levels }) => levels.some((level) => level !== null)))
  const hourHasForecast = heatmap?.points.some(({ levels }) => levels[hour] != null)
  const value = heatmap?.hours_utc[hour]
  return <div className="forecast-dock">
    <div className="forecast-head">
      <div className="forecast-title"><Cloud size={17} aria-hidden="true" /> <label htmlFor="forecast">Weather forecast</label></div>
      <output htmlFor="forecast" className="forecast-time">{available && value ? `+${hour}h · ${timestamp(value)}` : '0–48 hours from departure'}</output>
    </div>
    <input id="forecast" className="forecast-range" type="range" min={0} max={48} step={1} value={hour} disabled={!available}
      aria-valuetext={value ? `Plus ${hour} hours, ${timestamp(value)}` : `Plus ${hour} hours`}
      onChange={(event) => { const next = Number(event.target.value); setHour(next); onHour(next) }} />
    <div className="forecast-scale" aria-hidden="true">{[0, 6, 12, 18, 24, 30, 36, 42, 48].map((tick) => <span key={tick}>+{tick}h</span>)}</div>
    {(loading || error || (heatmap && !hourHasForecast)) && <p className="forecast-status" role="status">
      {loading ? 'Loading the corridor forecast…' : error || 'Forecast unavailable for this hour.'}
    </p>}
  </div>
}

export const TripMap = memo(function TripMap({ plan, heatmap, heatKey, heatLoading, heatError, active, busy, selection, onSelect }: {
  plan: Plan | null; heatmap: Heatmap | null; heatKey: number; heatLoading: boolean; heatError: string
  active: string | null; busy: boolean; selection: CheckpointSelection | null; onSelect: (id: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapInstance | null>(null)
  const popup = useRef<Popup | null>(null)
  const badges = useRef(new Map<string, Marker>())
  const drawHour = useRef<((hour: number) => void) | null>(null)
  const raf = useRef(0)
  const callbacks = useRef({ plan, onSelect })
  const [ready, setReady] = useState(false)
  const [mapNote, setMapNote] = useState('')
  useEffect(() => { callbacks.current = { plan, onSelect } }, [plan, onSelect])

  useEffect(() => {
    if (!container.current) return
    let map: MapInstance
    try {
      map = new MapLibreMap({ container: container.current, style: mapStyle, center: [-98, 38], zoom: 3.6,
        minZoom: 2, maxZoom: 16, dragRotate: false, touchPitch: false, renderWorldCopies: false, attributionControl: { compact: true } })
    } catch {
      setMapNote('Interactive maps require WebGL. Route comparisons are available below.')
      return
    }
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    let usingFallback = false
    map.on('error', () => {
      if (!map.getStyle() && !usingFallback) {
        usingFallback = true
        setMapNote('Basemap unavailable. Route and weather overlays remain available.')
        map.setStyle({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#111b27' } }] }, { diff: false })
      }
    })
    map.once('load', () => {
      addTripLayers(map)
      setReady(true)
      map.on('mousemove', (event) => {
        map.getCanvas().style.cursor = map.queryRenderedFeatures(event.point, { layers: ['checkpoint-dots', 'route-risk'] }).length ? 'pointer' : ''
      })
      map.on('click', (event) => {
        const dot = map.queryRenderedFeatures(event.point, { layers: ['checkpoint-dots'] })[0]
        const line = dot ?? map.queryRenderedFeatures(event.point, { layers: ['route-selected', 'route-risk'] })[0]
        if (!line) return
        const route = callbacks.current.plan?.routes.find(({ id }) => id === line.properties.route)
        if (!route) return
        callbacks.current.onSelect(route.id)
        if (dot) {
          const checkpoint = route.checkpoints[dot.properties.index]
          if (checkpoint) showPopup(map, checkpoint.point, checkpointContent({ route, checkpoint }))
        } else {
          showPopup(map, event.lngLat.toArray(), routeContent(route))
        }
      })
    })
    return () => {
      popup.current?.remove()
      cancelAnimationFrame(raf.current)
      map.remove()
      mapRef.current = null
    }
  }, [])

  function showPopup(map: MapInstance, point: Point, content: HTMLElement) {
    popup.current?.remove()
    popup.current = new Popup({ maxWidth: '282px', offset: 10, focusAfterOpen: false })
      .setLngLat(point).setDOMContent(content).addTo(map)
  }

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    popup.current?.remove()
    const routes = plan?.routes ?? []
    setFeatures(map, 'route-lines', routes.flatMap((route) => route.segments.map((segment) =>
      feature({ type: 'LineString', coordinates: segment.coordinates }, { route: route.id, risk: segment.level ?? -1 }))))
    setFeatures(map, 'checkpoints', routes.flatMap((route) => route.checkpoints.map((checkpoint, index) =>
      feature({ type: 'Point', coordinates: checkpoint.point }, { route: route.id, index, risk: checkpoint.level ?? -1 }))))
    const path = routes[0]?.checkpoints
    setFeatures(map, 'endpoints', path ? [path[0], path[path.length - 1]].map((checkpoint) => feature({ type: 'Point', coordinates: checkpoint.point }, {})) : [])
    for (const [index, route] of routes.entries()) {
      const position = Math.round((route.checkpoints.length - 1) * (0.40 + index * 0.09))
      const point = route.checkpoints[position].point
      const label = document.createElement('button')
      label.type = 'button'
      label.className = 'map-route-badge'
      label.textContent = route.id
      label.title = `Route ${route.id} · ${route.name}`
      label.setAttribute('aria-label', `Select route ${route.id} on the map`)
      label.addEventListener('click', (event) => {
        event.stopPropagation()
        callbacks.current.onSelect(route.id)
        showPopup(map, point, routeContent(route))
      })
      badges.current.set(route.id, new Marker({ element: label, anchor: 'bottom', offset: [0, -5] }).setLngLat(point).addTo(map))
    }
    fitPlan(map, plan)
    return () => {
      for (const badge of badges.current.values()) badge.remove()
      badges.current.clear()
    }
  }, [plan, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    map.setFilter('route-selected', ['==', ['get', 'route'], active ?? ''])
    map.setPaintProperty('route-risk', 'line-opacity', active ? ['case', ['==', ['get', 'route'], active], 1, 0.64] : 1)
    map.setLayoutProperty('checkpoint-dots', 'circle-sort-key', active ? ['case', ['==', ['get', 'route'], active], 1, 0] : 0)
    for (const [id, badge] of badges.current) badge.getElement().setAttribute('aria-pressed', String(id === active))
  }, [active, plan, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !heatmap?.points.length) return
    const corridor = makeCorridor(heatmap)
    corridor.draw(0)
    map.addSource('weather-corridor', { type: 'canvas', canvas: corridor.canvas, coordinates: corridor.coordinates, animate: false })
    map.addLayer({ id: 'weather-corridor', type: 'raster', source: 'weather-corridor', paint: { 'raster-fade-duration': 0 } }, 'route-casing')
    drawHour.current = (hour) => {
      cancelAnimationFrame(raf.current)
      raf.current = requestAnimationFrame(() => {
        corridor.draw(hour)
        const source = map.getSource<CanvasSource>('weather-corridor')
        if (source) {
          source.play()
          source.pause()
          map.triggerRepaint()
        }
      })
    }
    return () => {
      cancelAnimationFrame(raf.current)
      drawHour.current = null
      if (mapRef.current === map && map.getLayer('weather-corridor')) {
        map.removeLayer('weather-corridor')
        map.removeSource('weather-corridor')
      }
    }
  }, [heatmap, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !selection) return
    map.easeTo({ center: selection.checkpoint.point, duration: reducedMotion() ? 0 : 340 })
    showPopup(map, selection.checkpoint.point, checkpointContent(selection))
  }, [ready, selection])

  return <section className="panel map-panel" aria-labelledby="map-title">
    <div className="panel-heading map-heading">
      <div className="section-title"><MapIcon size={18} aria-hidden="true" /><h2 id="map-title">Trip map</h2></div>
      <span className="map-count">{plan ? `${plan.routes.length} route${plan.routes.length === 1 ? '' : 's'} · ${plan.routes.reduce((count, route) => count + route.checkpoints.length, 0)} checkpoints` : 'Truck route planning'}</span>
    </div>
    <div className="map-stage">
      <div className="map-canvas" ref={container} aria-label="Interactive map of the trip corridor" />
      {mapNote && <div className="map-notice" role="status">{mapNote}</div>}
      {busy && <div className="map-notice" role="status">Finding routes and checking weather at each ETA…</div>}
      <div className="map-controls" aria-label="Map controls">
        <button type="button" title="Zoom in" aria-label="Zoom in" disabled={!ready} onClick={() => mapRef.current?.zoomIn({ duration: reducedMotion() ? 0 : 250 })}><Plus size={17} /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" disabled={!ready} onClick={() => mapRef.current?.zoomOut({ duration: reducedMotion() ? 0 : 250 })}><Minus size={17} /></button>
        <button type="button" title="Fit all routes" aria-label="Fit all routes" disabled={!ready || !plan} onClick={() => { if (mapRef.current) fitPlan(mapRef.current, plan) }}><Crosshair size={17} /></button>
      </div>
      <div className="map-legend" aria-label="Weather risk legend">
        <div className="legend-title"><Layers3 size={14} aria-hidden="true" /> Weather risk</div>
        <ul>{riskNames.map((level, index) => <li key={level}><span style={{ background: riskColors[index] }} />{level}</li>)}</ul>
      </div>
    </div>
    <ForecastSlider key={heatKey} heatmap={heatmap} loading={heatLoading} error={heatError} onHour={(hour) => drawHour.current?.(hour)} />
  </section>
})
