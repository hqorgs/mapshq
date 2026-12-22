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
