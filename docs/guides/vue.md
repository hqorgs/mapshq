# Vue address autocomplete (#120)

Add MapsHQ address typeahead to a Vue 3 application using a publishable key (`mapshq_pk_*`).

## Install

```bash
bun add @mapshq/sdk
```

## Example component

This is [`examples/vue/AddressAutocomplete.vue`](../../examples/vue/AddressAutocomplete.vue).

```vue
<script setup lang="ts">
import type { Coordinates, Place } from '@mapshq/sdk'
import { createClient } from '@mapshq/sdk'
import { ref } from 'vue'

const props = defineProps<{ apiKey: string, countries?: string[], proximity?: Coordinates }>()
const emit = defineEmits<{ select: [place: Place] }>()

const session = createClient({ key: props.apiKey }).session()
const query = ref('')
const places = ref<Place[]>([])
const error = ref('')
let request: AbortController | undefined

async function search() {
  error.value = ''
  request?.abort()
  if (query.value.trim().length < 3) {
    places.value = []
    return
  }
  const { signal } = request = new AbortController()
  await new Promise(resolve => setTimeout(resolve, 150))
  if (signal.aborted) return
  try {
    const { results } = await session.suggest({ q: query.value, countries: props.countries, proximity: props.proximity, limit: 5 }, { signal })
    if (!signal.aborted) places.value = results
  }
  catch (cause) {
    if (!signal.aborted) error.value = (cause as Error).message
  }
}

async function pick(place: Place) {
  request?.abort()
  query.value = place.text
  places.value = []
  try {
    // Ends the session: every keystroke and this call are billed as one.
    emit('select', place.id ? (await session.retrieve(place.id)).results[0] : place)
  }
  catch (cause) {
    error.value = (cause as Error).message
  }
}
</script>

<template>
  <div>
    <input v-model="query" type="text" autocomplete="off" aria-label="Address" @input="search">
    <ul>
      <li v-for="place in places" :key="place.id ?? place.text">
        <button type="button" @click="pick(place)">{{ place.text }}</button>
      </li>
    </ul>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
```

## Props and events

| Name | Type | Description |
|---|---|---|
| `apiKey` | `string` | Publishable key with the `geocode` scope |
| `countries` | `string[]` | Only these countries (ISO 3166-1 alpha-2) |
| `proximity` | `{ lat: number, lng: number }` | Prefer addresses near this point |
| `@select` | `(place: Place) => void` | The chosen address |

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
