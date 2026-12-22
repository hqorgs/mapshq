# Vue address autocomplete (#120)

Add MapsHQ address typeahead to a Vue 3 application using a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

See the full runnable example at [`examples/vue/AddressAutocomplete.vue`](../../examples/vue/AddressAutocomplete.vue).

```vue
<script setup lang="ts">
import { MapsHQ } from '@mapshq/sdk'
import { ref } from 'vue'

const props = defineProps<{ apiKey: string, countries?: string[] }>()
const emit = defineEmits<{ select: [place: unknown] }>()

const client = new MapsHQ({ apiKey: props.apiKey })
const query = ref('')
const sessionToken = ref(crypto.randomUUID())
const suggestions = ref<Array<{ id: string, text: string }>>([])

async function onInput() {
  if (query.value.trim().length < 3) {
    suggestions.value = []
    return
  }
  const { results } = await client.suggest({ q: query.value, session_token: sessionToken.value, countries: props.countries })
  suggestions.value = results
}

async function pick(id: string) {
  const place = await client.retrieve(id, { session_token: sessionToken.value })
  sessionToken.value = crypto.randomUUID()
  suggestions.value = []
  emit('select', place)
}
</script>
```

## Props & events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key (`mapshq_pk_*`) with `geocode` scope and origin allowlist |
| `countries` | `string[]` | Optional ISO-2 country filter |
| `proximity` | `{ lat: number, lng: number }` | Optional bias coordinates |
| `@select` | `(place: GeocodingResult) => void` | Emitted after `GET /v1/retrieve/{id}` completes the session |

## Key & session rules

- Never embed a secret key (`mapshq_sk_*`) in client-side Vue components.
- Rotate `sessionToken` after each `retrieve` call so every selection bills cleanly as one typeahead session.
