import { CalendarClock, ChevronDown, CircleDot, Flag, LoaderCircle, Route as RouteIcon, Weight } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { searchPlaces } from './api'
import { localInput, nextHour } from './model'
import type { Place, TripInput } from './model'

const defaultOrigin = { label: 'Dallas, TX', lat: 32.7767, lon: -96.797 }
const defaultDestination = { label: 'Denver, CO', lat: 39.7392, lon: -104.9903 }
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ')

function PlaceField({ id, label, place, onPick, error }: {
  id: string; label: string; place: Place | null; onPick: (place: Place | null) => void; error?: string
}) {
  const [query, setQuery] = useState(place?.label ?? '')
  const [focused, setFocused] = useState(false)
  const [matches, setMatches] = useState<Place[]>([])
  const [active, setActive] = useState(-1)
  const [status, setStatus] = useState('')
  const open = focused && place === null && query.trim().length >= 3

  useEffect(() => {
    if (!open) return
    const request = new AbortController()
    const timer = window.setTimeout(() => {
      setStatus('Searching…')
      searchPlaces(query.trim(), request.signal).then(({ places }) => {
        setMatches(places)
        setStatus(places.length ? '' : 'No places found. Try adding a city or state.')
      }).catch((error: Error) => {
        if (!request.signal.aborted) setStatus(error.message)
      })
    }, 300)
    return () => {
      window.clearTimeout(timer)
      request.abort()
    }
  }, [open, query])

  function choose(value: Place) {
    setQuery(value.label)
    setActive(-1)
    onPick(value)
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setFocused(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setFocused(true)
      const change = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => matches.length === 0 ? -1 : Math.min(matches.length - 1, Math.max(0, index + change)))
    } else if (event.key === 'Enter' && open && matches[active]) {
      event.preventDefault()
      choose(matches[active])
    }
  }

  const Icon = id === 'origin' ? CircleDot : Flag
  return <div className="field place-field">
    <label htmlFor={id}>{label}</label>
    <div className="input-shell">
      <Icon size={16} aria-hidden="true" />
      <input id={id} role="combobox" value={query} onChange={(event) => {
        setQuery(event.target.value)
        setMatches([])
        setActive(-1)
        setStatus('')
        setFocused(true)
        onPick(null)
      }} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={navigate}
        maxLength={120} placeholder={id === 'origin' ? 'Dallas, TX' : 'Denver, CO'}
        autoComplete="off" spellCheck={false} aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? `${id}-options` : undefined} aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-option-${active}` : undefined} />
    </div>
    {error && <span id={`${id}-error`} className="field-error">{error}</span>}
    {open && <div className="place-popover">
      <ul role="listbox" id={`${id}-options`} aria-label={`${label} search results`}>
        {matches.map((value, index) => <li key={value.label} id={`${id}-option-${index}`} role="option"
          aria-selected={index === active} onPointerDown={(event) => event.preventDefault()}
          onClick={() => choose(value)}>{value.label}</li>)}
      </ul>
      {status && <div className="place-status" role="status">{status}</div>}
    </div>}
  </div>
}

export function TripForm({ busy, onPlan }: { busy: boolean; onPlan: (trip: TripInput) => void }) {
  const [origin, setOrigin] = useState<Place | null>(defaultOrigin)
  const [destination, setDestination] = useState<Place | null>(defaultDestination)
  const [departure, setDeparture] = useState(nextHour)
  const [load, setLoad] = useState('38,000')
  const [interval, setIntervalMiles] = useState(25)
  const [errors, setErrors] = useState<Record<string, string>>({})

  function clearError(field: string) {
    setErrors((previous) => ({ ...previous, [field]: '' }))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const date = new Date(departure)
    const weight = Number(load.replaceAll(',', ''))
    const now = Date.now()
    const nextErrors: Record<string, string> = {}
    if (!origin) nextErrors.origin = 'Choose a search result.'
    if (!destination) nextErrors.destination = 'Choose a search result.'
    else if (origin?.lat === destination.lat && origin?.lon === destination.lon) nextErrors.destination = 'Choose a different destination.'
    if (!Number.isFinite(date.getTime()) || date.getTime() < now - 60_000 || date.getTime() > now + 7 * 86_400_000) {
      nextErrors.departure = 'Choose a time in the next 7 days.'
    }
    if (!/^\d[\d,]*$/.test(load) || !Number.isInteger(weight) || weight < 1 || weight > 200_000) {
      nextErrors.load = 'Enter 1–200,000 lb.'
    }
    setErrors(nextErrors)
    const invalidField = Object.keys(nextErrors)[0]
    if (invalidField) {
      document.getElementById(invalidField)?.focus()
    } else if (origin && destination) {
      onPlan({ origin, destination, departure_time: date.toISOString(), load_lb: weight, interval_miles: interval })
    }
  }

  return <form className="trip-form panel" onSubmit={submit} aria-label="Trip inputs" aria-busy={busy} noValidate>
    <PlaceField id="origin" label="Origin" place={origin} error={errors.origin} onPick={(place) => { setOrigin(place); clearError('origin') }} />
    <PlaceField id="destination" label="Destination" place={destination} error={errors.destination} onPick={(place) => { setDestination(place); clearError('destination') }} />
    <div className="field">
      <label htmlFor="departure">Departure <span className="field-note" title={timeZone}>Local time</span></label>
      <div className="input-shell date-shell">
        <CalendarClock size={16} aria-hidden="true" />
        <input id="departure" type="datetime-local" value={departure} onChange={(event) => { setDeparture(event.target.value); clearError('departure') }}
          min={localInput(new Date())} max={localInput(new Date(Date.now() + 7 * 86_400_000))} aria-invalid={Boolean(errors.departure)}
          aria-describedby={errors.departure ? 'departure-error' : undefined} />
      </div>
      {errors.departure && <span className="field-error" id="departure-error">{errors.departure}</span>}
    </div>
    <div className="field load-field">
      <label htmlFor="load">Load weight</label>
      <div className="input-shell">
        <Weight size={16} aria-hidden="true" />
        <input id="load" inputMode="numeric" value={load} onChange={(event) => { setLoad(event.target.value); clearError('load') }} maxLength={9}
          aria-invalid={Boolean(errors.load)} aria-describedby={errors.load ? 'load-error' : undefined} />
        <span className="input-unit">lb</span>
      </div>
      {errors.load && <span className="field-error" id="load-error">{errors.load}</span>}
    </div>
    <div className="field interval-field">
      <label htmlFor="interval">Checkpoints</label>
      <div className="input-shell select-shell">
        <select id="interval" value={interval} onChange={(event) => setIntervalMiles(Number(event.target.value))}>
          {[10, 25, 50].map((value) => <option key={value} value={value}>Every {value} mi</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </div>
    </div>
    <button className="primary-button" type="submit" disabled={busy}>
      {busy ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <RouteIcon size={17} aria-hidden="true" />}
      {busy ? 'Finding routes…' : 'Generate Routes'}
    </button>
  </form>
}
