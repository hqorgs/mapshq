import { createApp } from 'vue'
import AddressAutocomplete from './AddressAutocomplete.vue'

createApp(AddressAutocomplete, {
  apiKey: import.meta.env.VITE_MAPSHQ_KEY,
  onSelect: console.log,
}).mount('#app')
