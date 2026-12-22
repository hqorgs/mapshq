# Svelte address autocomplete (#120)

Add MapsHQ address typeahead to a Svelte or SvelteKit form using a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

See the full runnable example at [`examples/svelte/AddressAutocomplete.svelte`](../../examples/svelte/AddressAutocomplete.svelte).

```svelte
<script lang="ts">
  import { MapsHQ } from '@mapshq/sdk'

  export let apiKey: string
  export let countries: string[] | undefined = undefined
  export let onSelect: (place: unknown) => void = () => {}

  const client = new MapsHQ({ apiKey })
  let query = ''
  let sessionToken = crypto.randomUUID()
  let suggestions: Array<{ id: string, text: string }> = []

  async function onInput() {
    if (query.trim().length < 3) {
      suggestions = []
      return
    }
    const { results } = await client.suggest({ q: query, session_token: sessionToken, countries })
    suggestions = results
  }

  async function pick(id: string) {
    const place = await client.retrieve(id, { session_token: sessionToken })
    sessionToken = crypto.randomUUID()
    suggestions = []
    onSelect(place)
  }
</script>
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) restricted to your browser origin |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `onSelect` | `(place: GeocodingResult) => void` | Invoked when `retrieve` returns the chosen address |
