import { useEffect, useId, useRef, useState } from 'react'
import { api, type Place } from '../lib/api'

interface Props {
  label: string
  placeholder: string
  value: Place | null
  onChange: (place: Place | null) => void
  marker: 'origin' | 'destination'
}

export function PlaceInput({ label, placeholder, value, onChange, marker }: Props) {
  const id = useId()
  const [text, setText] = useState(value?.label ?? '')
  const [results, setResults] = useState<Place[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [loading, setLoading] = useState(false)
  const typed = useRef(false)

  // Keep the box in sync when the place is set from outside (swap, example trips).
  // A null value caused by the user typing must not wipe what they typed.
  useEffect(() => {
    if (!value && typed.current) return
    typed.current = false
    setText(value?.label ?? '')
  }, [value])

  useEffect(() => {
    if (!typed.current || text.trim().length < 2) {
      setResults([])
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      api
        .geocode(text, ctrl.signal)
        .then((r) => {
          setResults(r)
          setActive(0)
          setOpen(true)
        })
        .catch(() => {})
        .finally(() => setLoading(false))
    }, 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text])

  const pick = (p: Place) => {
    onChange(p)
    setOpen(false)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open || !results.length) return
    if (e.key === 'ArrowDown') setActive((a) => (a + 1) % results.length)
    else if (e.key === 'ArrowUp') setActive((a) => (a - 1 + results.length) % results.length)
    else if (e.key === 'Enter') pick(results[active])
    else if (e.key === 'Escape') setOpen(false)
    else return
    e.preventDefault()
  }

  return (
    <div className="field place-field">
      <label htmlFor={id}>{label}</label>
      <div className="place-input">
        <span className={`pin pin-${marker}`} aria-hidden />
        <input
          id={id}
          value={text}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onChange={(e) => {
            typed.current = true
            setText(e.target.value)
            if (value) onChange(null)
          }}
          onFocus={(e) => {
            e.target.select()
            if (results.length) setOpen(true)
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
        />
        {loading && <span className="spinner small" aria-hidden />}
      </div>
      {open && results.length > 0 && (
        <ul className="suggestions" id={`${id}-list`} role="listbox">
          {results.map((r, i) => (
            <li
              key={`${r.lon},${r.lat},${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(r)
              }}
            >
              <strong>{r.name || r.label}</strong>
              {r.context && <span>{r.context}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
