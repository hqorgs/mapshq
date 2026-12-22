# React address autocomplete (#120)

Add MapsHQ address typeahead to a React checkout or profile form with a publishable key (`mapshq_pk_*`) restricted to your app's origin.

## Install

```bash
bun add @mapshq/sdk
```

## Example component

This is [`examples/react/AddressAutocomplete.tsx`](../../examples/react/AddressAutocomplete.tsx).

```tsx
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
```

## Props and events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key with the `geocode` scope |
| `countries` | `string[]` | Only these countries (ISO 3166-1 alpha-2) |
| `proximity` | `{ lat: number, lng: number }` | Prefer addresses near this point |
| `onSelect` | `(place: Place) => void` | Called with the chosen address |

## What you get

A `Place`, such as:

```json
{
  "id": "...",
  "text": "Unter den Linden 1, 10117 Berlin",
  "center": { "lat": 52.5171, "lng": 13.3966 },
  "placeType": "address",
  "properties": {
    "house_number": "1",
    "street": "Unter den Linden",
    "postcode": "10117",
    "city": "Berlin",
    "state": "Berlin",
    "country_code": "de",
    "confidence": "rooftop"
  }
}
```

A part the data does not have is `null`.

## Key and session rules

- Use a **publishable** key (`mapshq_pk_...`) that allows your site's origin. A secret key in a
  browser is refused.
- `client.session()` gives one search's keystrokes and its `retrieve` the same token, so they are
  billed as one session, and starts a new one after each `retrieve`.
