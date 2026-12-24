<script setup lang="ts">
const { places, error, search, pick } = useMapsHQAddress()
const query = ref('')

async function choose(place: typeof places.value[number]) {
  const { text } = await pick(place)
  query.value = text
}
</script>

<template>
  <div>
    <input v-model="query" type="text" autocomplete="off" aria-label="Address" @input="search(query)">
    <ul>
      <li v-for="place in places" :key="place.id ?? place.text">
        <button type="button" @click="choose(place)">{{ place.text }}</button>
      </li>
    </ul>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
