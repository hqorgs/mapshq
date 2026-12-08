<script setup lang="ts">
import { createClient, type PlaceFeature, type SuggestItem } from '@mapshq/sdk'
import { ref, watch } from 'vue'

const emit = defineEmits<{ select: [place: PlaceFeature] }>()
const client = createClient({ key: import.meta.env.VITE_MAPSHQ_KEY || '' })
const session = client.session()

const query = ref('')
const items = ref<SuggestItem[]>([])
let timer: ReturnType<typeof setTimeout> | undefined

watch(query, (val) => {
  clearTimeout(timer)
  if (val.trim().length < 2) {
    items.value = []
    return
  }
  timer = setTimeout(async () => {
    const res = await session.suggest({ q: val.trim(), limit: 5 })
    items.value = res.results
  }, 150)
})

async function pick(item: SuggestItem) {
  query.value = item.label
  items.value = []
  const { result } = await session.retrieve(item.id)
  emit('select', result)
}
</script>

<template>
  <div>
    <input v-model="query" type="search" placeholder="Start typing an address..." aria-label="Address">
    <ul v-if="items.length" role="listbox">
      <li v-for="item in items" :key="item.id">
        <button type="button" @click="pick(item)">{{ item.label }}</button>
      </li>
    </ul>
  </div>
</template>
