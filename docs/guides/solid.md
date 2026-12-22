# SolidJS address autocomplete (#120)

Add MapsHQ address typeahead to a SolidJS application with fine-grained signals and a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

See the full runnable example at [`examples/solid/AddressAutocomplete.tsx`](../../examples/solid/AddressAutocomplete.tsx).

```tsx
import { MapsHQ } from '@mapshq/sdk'
import { createSignal, For } from 'solid-js'

export function AddressAutocomplete(props: { apiKey: string, countries?: string[], onSelect: (place: unknown) => void }) {
  const client = new MapsHQ({ apiKey: props.apiKey })
  const [sessionToken, setSessionToken] = createSignal(crypto.randomUUID())
  const [suggestions, setSuggestions] = createSignal<Array<{ id: string, text: string }>>([])

  async function onInput(q: string) {
    if (q.trim().length < 3) {
      setSuggestions([])
      return
    }
    const { results } = await client.suggest({ q, session_token: sessionToken(), countries: props.countries })
    setSuggestions(results)
  }

  async function pick(id: string) {
    const place = await client.retrieve(id, { session_token: sessionToken() })
    setSessionToken(crypto.randomUUID())
    setSuggestions([])
    props.onSelect(place)
  }

  return (
    <div>
      <input type="text" onInput={e => void onInput(e.currentTarget.value)} />
      <ul>
        <For each={suggestions()}>{s => <li><button type="button" onClick={() => void pick(s.id)}>{s.text}</button></li>}</For>
      </ul>
    </div>
  )
}
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) with `geocode` scope |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `onSelect` | `(place: GeocodingResult) => void` | Called with the resolved address after `retrieve` |
