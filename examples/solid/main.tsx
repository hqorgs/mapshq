import { render } from '@solidjs/web'
import { AddressAutocomplete } from './AddressAutocomplete'

render(
  () => <AddressAutocomplete apiKey={import.meta.env.VITE_MAPSHQ_KEY} onSelect={place => console.log(place)} />,
  document.getElementById('app')!,
)
