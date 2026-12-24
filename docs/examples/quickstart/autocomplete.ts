// Quickstart (docs/quickstart.md): an address field that suggests as people type, with ts-maps.
// Run in a DOM by tests/docs/examples-widget.test.ts against the local API.

// #region widget
import { AddressAutocomplete } from 'ts-maps/autocomplete'
import { MapsHQGeocoder } from 'ts-maps/services'
import 'ts-maps/autocomplete.css'

/**
 * Attach suggestions to an address input. Use a publishable key
 * (`mapshq_pk_…`) that lists your site's origin: it is safe in page source.
 */
export function attachAddressAutocomplete(input: HTMLInputElement | string, apiKey: string, options: { baseUrl?: string, fetch?: typeof fetch } = {}): AddressAutocomplete {
  const provider = new MapsHQGeocoder({ apiKey, ...options })
  const autocomplete = new AddressAutocomplete(input, { provider, countries: ['US'] })
  autocomplete.on('select', ({ result }) => {
    console.log(result.text, result.center, result.properties?.confidence)
  })
  return autocomplete
}
// #endregion widget
