import { createRoot } from 'react-dom/client'
import { AddressAutocomplete } from './AddressAutocomplete'

createRoot(document.getElementById('app')!).render(
  <AddressAutocomplete apiKey={import.meta.env.VITE_MAPSHQ_KEY} onSelect={place => console.log(place)} />,
)
