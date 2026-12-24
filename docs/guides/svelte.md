# Svelte address autocomplete (#120)

Add MapsHQ address typeahead to a Svelte or SvelteKit form using a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

This is [`examples/svelte/AddressAutocomplete.svelte`](../../examples/svelte/AddressAutocomplete.svelte).

```svelte
<script lang="ts">
  import type { Coordinates, Place } from '@mapshq/sdk'
  import { createClient } from '@mapshq/sdk'

  interface Props {
    apiKey: string
    countries?: string[]
    proximity?: Coordinates
    onSelect?: (place: Place) => void
  }
  const { apiKey, countries, proximity, onSelect }: Props = $props()

  const session = $derived(createClient({ key: apiKey }).session())
  let query = $state('')
  let places = $state<Place[]>([])
  let error = $state('')
  let request: AbortController | undefined

  async function search() {
    error = ''
    request?.abort()
    if (query.trim().length < 3) {
      places = []
      return
    }
    const { signal } = request = new AbortController()
    await new Promise(resolve => setTimeout(resolve, 150))
    if (signal.aborted) return
    try {
      const { results } = await session.suggest({ q: query, countries, proximity, limit: 5 }, { signal })
      if (!signal.aborted) places = results
    }
    catch (cause) {
      if (!signal.aborted) error = (cause as Error).message
    }
  }

  async function pick(place: Place) {
    request?.abort()
    query = place.text
    places = []
    try {
      // Ends the session: every keystroke and this call are billed as one.
      onSelect?.(place.id ? (await session.retrieve(place.id)).results[0] : place)
    }
    catch (cause) {
      error = (cause as Error).message
    }
  }
</script>

<input type="text" autocomplete="off" aria-label="Address" bind:value={query} oninput={search} />
<ul>
  {#each places as place (place.id ?? place.text)}
    <li><button type="button" onclick={() => pick(place)}>{place.text}</button></li>
  {/each}
</ul>
{#if error}<p role="alert">{error}</p>{/if}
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
