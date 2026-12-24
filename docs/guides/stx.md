# stx address autocomplete (#120)

Integrate MapsHQ into an stx template using stx signals (`state`, `@input`, `@click`) and a publishable key (`mapshq_pk_*`).

## Example template

This is [`examples/stx/pages/address-form.stx`](../../examples/stx/pages/address-form.stx).

```html
<script client>
import type { Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'

const session = createClient({ key: import.meta.env.STX_PUBLIC_MAPSHQ_KEY }).session()
const query = state('')
const places = state<Place[]>([])
const chosen = state<Place | null>(null)
const error = state('')
let request: AbortController | undefined

async function search(event: Event) {
  const text = (event.target as HTMLInputElement).value
  query.set(text)
  error.set('')
  request?.abort()
  if (text.trim().length < 3) {
    places.set([])
    return
  }
  const { signal } = request = new AbortController()
  await new Promise(resolve => setTimeout(resolve, 150))
  if (signal.aborted) return
  try {
    const { results } = await session.suggest({ q: text, limit: 5 }, { signal })
    if (!signal.aborted) places.set(results)
  }
  catch (cause) {
    if (!signal.aborted) error.set((cause as Error).message)
  }
}

async function pick(place: Place) {
  request?.abort()
  query.set(place.text)
  places.set([])
  try {
    // Ends the session: every keystroke and this call are billed as one.
    chosen.set(place.id ? (await session.retrieve(place.id)).results[0] : place)
  }
  catch (cause) {
    error.set((cause as Error).message)
  }
}
</script>

<section class="mx-auto p-6 space-y-3 max-w-md">
  <label class="block font-medium text-sm" for="stx-address">Delivery address</label>
  <input id="stx-address" type="text" autocomplete="off" :value="query()" @input="search($event)" class="px-3 py-2 w-full border rounded" />
  <ul :if="places().length > 0" class="border divide-y rounded">
    <li :for="place in places()" :key="place.id ?? place.text">
      <button type="button" @click="pick(place)" class="px-3 py-2 w-full text-left text-sm">{{ place.text }}</button>
    </li>
  </ul>
  <p :if="error()" role="alert" class="text-sm">{{ error() }}</p>
  <p :if="chosen()" class="text-sm">{{ chosen()?.properties?.city }}, {{ chosen()?.properties?.postcode }}</p>
</section>
```

Set `STX_PUBLIC_MAPSHQ_KEY` in `.env`. It is written into the page, so it must be a publishable key.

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

## Native Craft samples

For macOS, iOS, and Android native screens (no WebView), see:
- [`examples/native/address-form/`](../../examples/native/address-form/README.md) — checkout address form using the native `TextInput` suggestions popover
- [`examples/native/address-verify/`](../../examples/native/address-verify/README.md) — structured address verification against `POST /v1/verify`
