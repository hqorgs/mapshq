# SolidJS address autocomplete (#120)

Add MapsHQ address typeahead to a SolidJS application with fine-grained signals and a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

This is [`examples/solid/AddressAutocomplete.tsx`](../../examples/solid/AddressAutocomplete.tsx).

```tsx
import type { Coordinates, Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'
import { createSignal, For, Show } from 'solid-js'

export interface AddressAutocompleteProps {
  apiKey: string
  countries?: string[]
  proximity?: Coordinates
  onSelect: (place: Place) => void
}

export function AddressAutocomplete(props: AddressAutocompleteProps) {
  const session = createClient({ key: props.apiKey }).session()
  const [query, setQuery] = createSignal('')
  const [places, setPlaces] = createSignal<Place[]>([])
  const [error, setError] = createSignal('')
  let request: AbortController | undefined

  async function search(text: string) {
    setQuery(text)
    setError('')
    request?.abort()
    if (text.trim().length < 3) {
      setPlaces([])
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries: props.countries, proximity: props.proximity, limit: 5 }, { signal })
      if (!signal.aborted) setPlaces(results)
    }
    catch (cause) {
      if (!signal.aborted) setError((cause as Error).message)
    }
  }

  async function pick(place: Place) {
    request?.abort()
    setQuery(place.text)
    setPlaces([])
    try {
      // Ends the session: every keystroke and this call are billed as one.
      props.onSelect(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      setError((cause as Error).message)
    }
  }

  return (
    <div>
      <input type="text" autocomplete="off" aria-label="Address" value={query()} onInput={e => void search(e.currentTarget.value)} />
      <ul>
        <For each={places()}>
          {(place: Place) => <li><button type="button" onClick={() => void pick(place)}>{place.text}</button></li>}
        </For>
      </ul>
      <Show when={error()}><p role="alert">{error()}</p></Show>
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
