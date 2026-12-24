# Nuxt address autocomplete (#120)

Use MapsHQ in Nuxt via a composable backed by `useRuntimeConfig().public.mapshqKey` (publishable key `mapshq_pk_*`) on the client and a private secret key on Nitro server routes.

## Install

```bash
bun add @mapshq/sdk
```

## Example composable

This is [`examples/nuxt/app/composables/useMapsHQAddress.ts`](../../examples/nuxt/app/composables/useMapsHQAddress.ts).

```ts
import type { Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'

/** Address search for a Nuxt component. The key is `runtimeConfig.public.mapshqKey`. */
export function useMapsHQAddress(options: { countries?: string[] } = {}) {
  const { public: { mapshqKey } } = useRuntimeConfig()
  const session = createClient({ key: String(mapshqKey) }).session()
  const places = ref<Place[]>([])
  const error = ref('')
  let request: AbortController | undefined

  async function search(text: string): Promise<void> {
    error.value = ''
    request?.abort()
    if (text.trim().length < 3) {
      places.value = []
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: text, countries: options.countries, limit: 5 }, { signal })
      if (!signal.aborted) places.value = results
    }
    catch (cause) {
      if (!signal.aborted) error.value = (cause as Error).message
    }
  }

  /** The whole address for a suggestion. Ends the session, so the search is billed once. */
  async function pick(place: Place): Promise<Place> {
    request?.abort()
    places.value = []
    return place.id ? (await session.retrieve(place.id)).results[0] : place
  }

  return { places, error, search, pick }
}
```

## Options and returned values

| Name | Type | Description |
|---|---|---|
| `runtimeConfig.public.mapshqKey` | `string` | Publishable key; set it with `NUXT_PUBLIC_MAPSHQ_KEY` |
| `countries` | `string[]` | Only these countries (ISO 3166-1 alpha-2) |
| `places` | `Ref<Place[]>` | The suggestions |
| `error` | `Ref<string>` | What went wrong, to show the user |
| `search(text)` | `Promise<void>` | Call it on input |
| `pick(place)` | `Promise<Place>` | The whole address for a suggestion |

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
