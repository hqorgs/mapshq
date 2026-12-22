import type { Coordinates, Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'
import { useMemo, useRef, useState } from 'react'

export interface AddressAutocompleteProps {
  apiKey: string
  countries?: string[]
  proximity?: Coordinates
  onSelect: (place: Place) => void
}

export function AddressAutocomplete({ apiKey, countries, proximity, onSelect }: AddressAutocompleteProps) {
  const session = useMemo(() => createClient({ key: apiKey }).session(), [apiKey])
  const request = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [error, setError] = useState('')

  async function search(text: string) {
    setQuery(text)
    setError('')
    request.current?.abort()
    if (text.trim().length < 3) {
      setPlaces([])
      return
    }
    const { signal } = request.current = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries, proximity, limit: 5 }, { signal })
      if (!signal.aborted) setPlaces(results)
    }
    catch (cause) {
      if (!signal.aborted) setError((cause as Error).message)
    }
  }

  async function pick(place: Place) {
    request.current?.abort()
    setQuery(place.text)
    setPlaces([])
    try {
      // Ends the session: every keystroke and this call are billed as one.
      onSelect(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <div>
      <input type="text" autoComplete="off" aria-label="Address" value={query} onChange={e => void search(e.target.value)} />
      <ul>
        {places.map(place => (
          <li key={place.id ?? place.text}>
            <button type="button" onClick={() => void pick(place)}>{place.text}</button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
