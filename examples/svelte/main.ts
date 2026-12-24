import { mount } from 'svelte'
import AddressAutocomplete from './AddressAutocomplete.svelte'

mount(AddressAutocomplete, {
  target: document.getElementById('app')!,
  props: { apiKey: import.meta.env.VITE_MAPSHQ_KEY, onSelect: console.log },
})
