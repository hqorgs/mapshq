# Nuxt address autocomplete (#120)

Use MapsHQ in Nuxt 3 via a composable backed by `useRuntimeConfig().public.mapshqKey` (publishable key `mapshq_pk_*`) on the client and a private secret key on Nitro server routes.

## Install

```bash
bun add @mapshq/sdk
```

## Example composable

See the full runnable example at [`examples/nuxt/useMapsHQAddress.ts`](../../examples/nuxt/useMapsHQAddress.ts).

```ts
import { MapsHQ } from '@mapshq/sdk'

export function useMapsHQAddress() {
  const { public: { mapshqKey } } = useRuntimeConfig()
  const client = new MapsHQ({ apiKey: String(mapshqKey) })
  const sessionToken = ref(crypto.randomUUID())
  const suggestions = ref<Array<{ id: string, text: string }>>([])

  async function search(q: string, countries?: string[]) {
    if (q.trim().length < 3) {
      suggestions.value = []
      return
    }
    const { results } = await client.suggest({ q, session_token: sessionToken.value, countries })
    suggestions.value = results
  }

  async function select(id: string) {
    const place = await client.retrieve(id, { session_token: sessionToken.value })
    sessionToken.value = crypto.randomUUID()
    suggestions.value = []
    return place
  }

  return { suggestions, search, select }
}
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `runtimeConfig.public.mapshqKey` | `string` | Publishable key (`mapshq_pk_*`) restricted to your Nuxt app origin |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `select(id)` | `Promise<GeocodingResult>` | Closes the session and rotates `sessionToken` |
