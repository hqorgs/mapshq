# stx address autocomplete (#120)

Integrate MapsHQ into an stx template using stx signals (`state`, `@input`, `@click`) and a publishable key (`mapshq_pk_*`).

## Example template

See the full runnable example at [`examples/stx/address-form.stx`](../../examples/stx/address-form.stx).

```html
<script client>
import { MapsHQ } from '@mapshq/sdk'

const client = new MapsHQ({ apiKey: 'mapshq_pk_your_publishable_key' })
const query = state('')
const sessionToken = state(crypto.randomUUID())
const suggestions = state<Array<{ id: string, text: string }>>([])

async function onInput(event: Event) {
  const value = (event.target as HTMLInputElement).value
  query.set(value)
  if (value.trim().length < 3) {
    suggestions.set([])
    return
  }
  const { results } = await client.suggest({ q: value, session_token: sessionToken() })
  suggestions.set(results)
}

async function pick(id: string) {
  const place = await client.retrieve(id, { session_token: sessionToken() })
  sessionToken.set(crypto.randomUUID())
  suggestions.set([])
  query.set(place.text)
}
</script>
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) restricted to your origin |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `pick(id)` | `Promise<void>` | Retrieves coordinates/components and starts a fresh session token |

## Native Craft samples

For macOS, iOS, and Android native screens (no WebView), see:
- [`examples/native/address-form/`](../../examples/native/address-form/README.md) — checkout address form using the native `TextInput` suggestions popover
- [`examples/native/address-verify/`](../../examples/native/address-verify/README.md) — structured address verification against `POST /v1/verify`
