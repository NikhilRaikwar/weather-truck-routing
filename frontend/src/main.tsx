import '@fontsource-variable/inter'
import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'

import { CircleAlert, Compass, Route as RouteIcon, Truck } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { loadHeatmap, makePlan } from './api'
import type { Heatmap, Plan, TripInput } from './model'
import { Results, RouteSummary } from './Results'
import { TripForm } from './TripForm'
import { TripMap } from './TripMap'
import type { CheckpointSelection } from './TripMap'

function App() {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null)
  const [trip, setTrip] = useState<TripInput | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [heatLoading, setHeatLoading] = useState(false)
  const [heatError, setHeatError] = useState('')
  const [error, setError] = useState('')
  const [planNumber, incrementPlan] = useState(0)
  const [selection, setSelection] = useState<CheckpointSelection | null>(null)
  const inflight = useRef<AbortController | null>(null)
  useEffect(() => () => { inflight.current?.abort() }, [])

  const selectRoute = useCallback((id: string) => {
    setActive(id)
    setSelection(null)
  }, [])

  async function generate(input: TripInput) {
    inflight.current?.abort()
    const request = new AbortController()
    inflight.current = request
    setBusy(true)
    setHeatLoading(false)
    setHeatError('')
    setError('')
    setPlan(null)
    setHeatmap(null)
    setTrip(null)
    setSelection(null)
    incrementPlan((value) => value + 1)
    let planned = false
    try {
      const result = await makePlan(input, request.signal)
      if (request.signal.aborted) return
      planned = true
      setPlan(result)
      setTrip(input)
      setActive(result.recommendation.route_id ?? result.routes[0]?.id ?? null)
      setBusy(false)
      setHeatLoading(true)
      const corridor = await loadHeatmap(input, request.signal)
      if (!request.signal.aborted) setHeatmap(corridor)
    } catch (cause) {
      if (!request.signal.aborted) {
        const message = cause instanceof Error ? cause.message : 'Try again in a moment.'
        if (planned) setHeatError(message)
        else setError(message)
      }
    } finally {
      if (!request.signal.aborted) {
        setBusy(false)
        setHeatLoading(false)
      }
    }
  }

  const route = plan?.routes.find((item) => item.id === active)
  return <>
    <header className="masthead">
      <div className="header-inner">
        <div className="brand"><span className="brand-icon"><Truck size={21} aria-hidden="true" /></span><span>Weather-Aware Routing</span></div>
        <nav aria-label="Main navigation"><a href="#plan-route" aria-current="page"><RouteIcon size={16} aria-hidden="true" /> Plan Route</a></nav>
      </div>
    </header>
    <main className="app-shell" id="plan-route">
      <div className="page-heading"><div className="page-mark"><Compass size={22} aria-hidden="true" /></div><div>
        <h1>Plan Route</h1><p>Compare truck routes by forecast risk and drive time.</p>
      </div></div>
      <TripForm busy={busy} onPlan={generate} />
      {error && <div className="warning-banner error-banner" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</div>}
      {plan?.warnings.map((warning) => <div className="warning-banner" key={warning} role="status"><CircleAlert size={16} aria-hidden="true" />{warning}</div>)}
      <div className="workspace-grid">
        <TripMap plan={plan} heatmap={heatmap} heatKey={planNumber} heatLoading={heatLoading} heatError={plan ? heatError : ''}
          active={active} busy={busy} selection={selection} onSelect={selectRoute} />
        <Results plan={plan} active={active} busy={busy} onSelect={selectRoute} />
        <RouteSummary key={planNumber} route={route} trip={trip} onCheckpoint={setSelection} />
      </div>
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
