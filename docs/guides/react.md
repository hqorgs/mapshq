# React address autocomplete (#120)

Add MapsHQ address typeahead to a React checkout or profile form with a publishable key (`mapshq_pk_*`) restricted to your app's origin.

## Install

```bash
bun add @mapshq/sdk
```

## Example component

See the full runnable example at [`examples/react/AddressAutocomplete.tsx`](../../examples/react/AddressAutocomplete.tsx).

```tsx
import { MapsHQ } from '@mapshq/sdk'
import { useMemo, useState } from 'react'

export function AddressAutocomplete({ apiKey, onSelect }: { apiKey: string, onSelect: (result: unknown) => void }) {
  const client = useMemo(() => new MapsHQ({ apiKey }), [apiKey])
  const [sessionToken, setSessionToken] = useState(() => crypto.randomUUID())
  const [suggestions, setSuggestions] = useState<Array<{ id: string, text: string }>>([])

  async function onInput(q: string) {
    if (q.trim().length < 3) {
      setSuggestions([])
      return
    }
    const { results } = await client.suggest({ q, session_token: sessionToken, limit: 5 })
    setSuggestions(results)
  }

  async function pick(id: string) {
    const place = await client.retrieve(id, { session_token: sessionToken })
    setSessionToken(crypto.randomUUID())
    setSuggestions([])
    onSelect(place)
  }

  return (
    <div>
      <input type="text" autoComplete="street-address" onChange={e => void onInput(e.target.value)} />
      <ul>
        {suggestions.map(s => (
          <li key={s.id}><button type="button" onClick={() => void pick(s.id)}>{s.text}</button></li>
        ))}
      </ul>
    </div>
  )
}
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) with `geocode` scope and origin allowlist |
| `countries` | `string[]` | Optional ISO-2 filter (e.g. `['US', 'CA']`) |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `onSelect` | `(place: GeocodingResult) => void` | Fired after `GET /v1/retrieve/{id}` completes the session |

## Key & session rules

- Always use a **publishable** key in React client bundles; secret keys (`mapshq_sk_*`) are rejected with `403 secret_key_in_browser`.
- Pass the same `session_token` across `suggest` and the closing `retrieve`, then rotate the token so up to 50 keystrokes bill as one session.
