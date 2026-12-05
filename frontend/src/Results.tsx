import { ArrowRight, ChartNoAxesColumn, CircleAlert, Clock3, GitCompareArrows, ListOrdered, MapPin, Route as RouteIcon, ShieldCheck, ShieldHalf } from 'lucide-react'
import { useState } from 'react'
import { driveTime, miles, riskColor, riskColors, riskName, riskNames, timestamp, unknownColor } from './model'
import type { Plan, Risk, Route, TripInput } from './model'
import type { CheckpointSelection } from './TripMap'

function RiskTag({ level }: { level: Risk | null }) {
  return <span className="risk-tag" style={{ color: riskColor(level) }}><span className="risk-dot" />{riskName(level)}</span>
}

export function Results({ plan, active, busy, onSelect }: {
  plan: Plan | null; active: string | null; busy: boolean; onSelect: (id: string) => void
}) {
  const recommendation = plan?.recommendation
  const winner = plan?.routes.find((route) => route.id === recommendation?.route_id)

  return <aside className="results" aria-label="Route results">
    <section className={`panel recommendation ${winner ? 'has-winner' : ''}`} aria-labelledby="recommendation-title">
      <div className="panel-heading">
        <div className="section-title"><ShieldCheck size={18} aria-hidden="true" /><h2 id="recommendation-title">Recommended route</h2></div>
        {winner && <span className="recommended-badge">Recommended</span>}
      </div>
      {winner ? <>
        <div className="winner-route"><span className="route-letter">{winner.id}</span><div><h3>{winner.name}</h3><p>Route {winner.id} · {miles(winner.distance_mi)} mi</p></div></div>
        <div className="winner-metrics">
          <div><span><Clock3 size={14} />Drive time</span><strong>{driveTime(winner.duration_s)}</strong></div>
          <div><span><ShieldHalf size={14} />Peak risk</span><strong><RiskTag level={winner.max_level} /></strong></div>
        </div>
        <p className="winner-arrival"><MapPin size={14} aria-hidden="true" /> Arrives {timestamp(winner.arrival_utc)}</p>
      </> : recommendation ? <div className="empty-copy alert-copy" role="status">
        <CircleAlert size={17} aria-hidden="true" /><div><strong>No route recommended</strong><p>{recommendation.reason}</p></div>
      </div> : <p className="empty-copy">{busy ? 'Evaluating weather along the available routes…' : 'Generate routes to compare forecast risk and drive time.'}</p>}
    </section>

    <section className="panel comparison" aria-labelledby="comparison-title">
      <div className="panel-heading"><div className="section-title"><GitCompareArrows size={18} aria-hidden="true" /><h2 id="comparison-title">Route comparison</h2></div></div>
      <table className="comparison-table">
        <thead><tr><th scope="col">Route</th><th scope="col">Severe</th><th scope="col">High</th><th scope="col">Avg</th><th scope="col">Drive</th></tr></thead>
        <tbody>{plan ? plan.routes.map((route) => <tr className={route.id === active ? 'selected-row' : ''} key={route.id}>
          <th scope="row"><button className="route-picker" type="button" aria-pressed={route.id === active} onClick={() => onSelect(route.id)} aria-label={`Show route ${route.id}, ${route.name}`}>
            <span className={`route-letter small ${route.id === winner?.id ? 'winning-letter' : ''}`}>{route.id}</span>
            <span><span className="route-picker-name">{route.name}</span>{route.no_travel_miles > 0 ? <small className="blocked-label">No Travel</small> : route.unknown_miles > 0 ? <small>Incomplete</small> : <small>{miles(route.distance_mi)} mi</small>}</span>
          </button></th>
          <td>{miles(route.severe_miles)} <small>mi</small></td><td>{miles(route.high_miles)} <small>mi</small></td>
          <td>{route.avg_risk === null ? '—' : route.avg_risk.toFixed(2)}</td><td>{driveTime(route.duration_s)}</td>
        </tr>) : <tr><td className="empty-copy" colSpan={5}>{busy ? 'Comparing truck routes…' : 'Available routes appear here.'}</td></tr>}</tbody>
      </table>
    </section>

    <section className="panel logic-panel" aria-labelledby="logic-title">
      <div className="panel-heading"><div className="section-title"><ListOrdered size={18} aria-hidden="true" /><h2 id="logic-title">Recommendation logic</h2></div></div>
      <ol className="logic-list">
        {['Fewest Severe miles', 'Fewest High miles', 'Lowest average risk', 'Shortest drive time'].map((label, index) => {
          const metric = recommendation?.comparisons[index]
          const value = metric && (metric.metric === 'duration_s' ? driveTime(metric.value) : metric.metric === 'avg_risk' ? `${metric.value.toFixed(2)} / 4` : `${miles(metric.value)} mi`)
          return <li key={label} className={metric?.decides ? 'logic-decides' : ''}><span>{label}</span>{value && <strong>{value}</strong>}</li>
        })}
      </ol>
      {winner && <p className="logic-reason">{recommendation?.reason}</p>}
    </section>

    <section className="panel rules-panel" aria-labelledby="rules-title">
      <div className="panel-heading"><div className="section-title"><ShieldHalf size={18} aria-hidden="true" /><h2 id="rules-title">Risk rules</h2></div></div>
      <table className="rules-table">
        <thead><tr><th scope="col">Condition</th>{riskNames.map((name, index) => <th scope="col" key={name} style={{ color: riskColors[index] }}>{name}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Wind <small>mph</small></th><td>&lt;25</td><td>25–&lt;35</td><td>35–&lt;45</td><td>45–&lt;55</td><td>≥55</td></tr>
          <tr><th scope="row">Rain <small>in/hr</small></th><td>&lt;0.10</td><td>0.10–&lt;0.25</td><td>0.25–&lt;0.50</td><td>0.50–1.00</td><td>&gt;1.00</td></tr>
          <tr><th scope="row">Snow <small>in/hr</small></th><td>&lt;0.5</td><td>0.5–&lt;1</td><td>1–&lt;2</td><td>2–3</td><td>&gt;3</td></tr>
        </tbody>
      </table>
      <div className="load-rules"><strong>Load overrides</strong><p>45–&lt;55 mph + over 30,000 lb <ArrowRight size={12} /> No Travel</p><p>35–&lt;45 mph + over 40,000 lb <ArrowRight size={12} /> Severe</p></div>
    </section>
  </aside>
}

function SummaryContent({ route, onCheckpoint }: { route: Route; onCheckpoint: (target: CheckpointSelection) => void }) {
  const [checkpoint, setCheckpoint] = useState('')
  const levels: { value: number; label: string; color: string }[] = route.miles_by_level.map((value, index) => ({ value, label: riskNames[index], color: riskColors[index] }))
  if (route.unknown_miles > 0) levels.push({ value: route.unknown_miles, label: 'Unavailable', color: unknownColor })
  return <>
    <div className="summary-metrics">
      <div><span>Distance</span><strong>{miles(route.distance_mi)} mi</strong></div>
      <div><span>Drive time</span><strong>{driveTime(route.duration_s)}</strong></div>
      <div><span>Arrival</span><strong>{timestamp(route.arrival_utc)}</strong></div>
      <div><span>Average risk</span><strong>{route.avg_risk === null ? 'Unavailable' : `${route.avg_risk.toFixed(2)} / 4`}</strong></div>
    </div>
    <div className="exposure-bar" aria-label="Distance by risk level">{levels.filter(({ value }) => value > 0).map(({ value, color, label }) =>
      <span key={label} style={{ flexBasis: `${100 * value / route.distance_mi}%`, background: color }} title={`${label}: ${miles(value)} mi`} />)}</div>
    <ul className="exposure-labels">{levels.map(({ value, color, label }) => <li key={label}><span style={{ background: color }} /><span>{label}</span> <strong>{miles(value)} mi</strong></li>)}</ul>
    <div className="checkpoint-picker">
      <label htmlFor="inspect-checkpoint">Inspect checkpoint</label>
      <select id="inspect-checkpoint" value={checkpoint} onChange={(event) => {
        setCheckpoint(event.target.value)
        const point = route.checkpoints[Number(event.target.value)]
        if (point && event.target.value !== '') onCheckpoint({ route, checkpoint: point })
      }}>
        <option value="">Select a mile marker</option>
        {route.checkpoints.map((point, index) => <option value={index} key={point.mile}>Mile {miles(point.mile)} · {riskName(point.level)} · {timestamp(point.eta_utc)}</option>)}
      </select>
    </div>
    {checkpoint !== '' && <CheckpointDetails point={route.checkpoints[Number(checkpoint)]} />}
  </>
}

function CheckpointDetails({ point }: { point: Route['checkpoints'][number] }) {
  return <div className="checkpoint-details">
    <RiskTag level={point.level} /><span>ETA {timestamp(point.eta_utc)}</span>
    {point.weather && <><span>Wind {point.weather.wind_mph} mph</span><span>Rain {point.weather.rain_in_hr.toFixed(2)} in/hr</span><span>Snow {point.weather.snow_in_hr.toFixed(2)} in/hr</span></>}
    {point.override && <span>{point.override}</span>}
  </div>
}

export function RouteSummary({ route, trip, onCheckpoint }: {
  route: Route | undefined; trip: TripInput | null; onCheckpoint: (target: CheckpointSelection) => void
}) {
  return <section className="panel route-summary" aria-labelledby="summary-title">
    <div className="panel-heading">
      <div className="section-title"><ChartNoAxesColumn size={18} aria-hidden="true" /><h2 id="summary-title">Route summary</h2></div>
      {route && <span className="summary-route-name"><RouteIcon size={14} />Route {route.id} · {route.name}</span>}
    </div>
    {route && trip ? <>
      <p className="summary-trip">{trip.origin.label} <ArrowRight size={14} /> {trip.destination.label}</p>
      <SummaryContent key={`${route.id}-${trip.departure_time}-${trip.load_lb}-${trip.interval_miles}`} route={route} onCheckpoint={onCheckpoint} />
    </> : <p className="empty-copy">Select a route to see its arrival time and distance by risk level.</p>}
  </section>
}
