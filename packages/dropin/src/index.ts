/**
 * Hosted drop-in MapsHQ address autocomplete script (#131).
 *
 * Built directly on `ts-maps/autocomplete` (`AddressAutocomplete`) and
 * `ts-maps/services` (`MapsHQGeocoder`), requiring no map and no framework.
 *
 * Supports two zero-build modes:
 *  1. `<mapshq-autocomplete data-key="mapshq_pk_..." data-countries="US,DE">`
 *  2. `<input data-mapshq-autocomplete data-key="mapshq_pk_..." data-field-city="#city" ...>`
 *
 * Fires a bubbling `mapshq:select` CustomEvent with `{ detail: { result } }`.
 */

import type { AutofillMapping } from 'ts-maps/autocomplete'
import type { GeocodingResult } from 'ts-maps/services'
import { AddressAutocomplete } from 'ts-maps/autocomplete'
import { MapsHQGeocoder } from 'ts-maps/services'

function readAutofillMapping(el: HTMLElement): AutofillMapping {
  const map: AutofillMapping = {}
  const d = el.dataset
  if (d.fieldLine1) map.street = d.fieldLine1
  if (d.fieldCity) map.city = d.fieldCity
  if (d.fieldRegion) map.region = d.fieldRegion
  if (d.fieldPostcode) map.postalCode = d.fieldPostcode
  if (d.fieldCountry) map.country = d.fieldCountry
  return map
}

function fillExtraFields(el: HTMLElement, result: GeocodingResult): void {
  const d = el.dataset
  const setVal = (selector: string | undefined, value: string | number | undefined) => {
    if (!selector || value === undefined || value === null) return
    const target = document.querySelector<HTMLInputElement>(selector)
    if (target) {
      target.value = String(value)
      target.dispatchEvent(new Event('input', { bubbles: true }))
      target.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }
  const center = result.center as { lat?: number, lng?: number } | [number, number] | undefined
  const lat = Array.isArray(center) ? center[1] : center?.lat
  const lng = Array.isArray(center) ? center[0] : center?.lng
  setVal(d.fieldLat, lat)
  setVal(d.fieldLng, lng)
}

function attachToInput(input: HTMLInputElement, hostEl: HTMLElement, fallbackKey?: string, fallbackBaseUrl?: string): AddressAutocomplete | null {
  const key = hostEl.dataset.key || fallbackKey || ''
  if (!key) return null

  const baseUrl = hostEl.dataset.baseUrl || fallbackBaseUrl || 'https://api.mapshq.org'
  const countries = hostEl.dataset.countries
    ? hostEl.dataset.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
    : undefined
  const language = hostEl.dataset.language || undefined
  const minLength = hostEl.dataset.minLength ? Number(hostEl.dataset.minLength) : 2
  const placeholder = hostEl.dataset.placeholder || input.placeholder || 'Enter an address'

  const provider = new MapsHQGeocoder({ apiKey: key, endpoint: baseUrl })
  const ac = new AddressAutocomplete(input, {
    provider,
    countries,
    language,
    minLength: Number.isFinite(minLength) ? minLength : 2,
    placeholder,
    autofill: readAutofillMapping(hostEl),
  })

  ac.on('select', ({ result }) => {
    fillExtraFields(hostEl, result)
    hostEl.dispatchEvent(new CustomEvent('mapshq:select', {
      bubbles: true,
      composed: true,
      detail: { result },
    }))
  })

  return ac
}

class MapsHQAutocompleteElement extends HTMLElement {
  private instance: AddressAutocomplete | null = null

  connectedCallback(): void {
    if (this.instance) return
    const input = document.createElement('input')
    input.type = 'text'
    input.autocomplete = 'street-address'
    input.setAttribute('part', 'input')
    input.style.fontFamily = 'inherit'
    input.style.width = '100%'
    if (this.dataset.placeholder) input.placeholder = this.dataset.placeholder
    if (this.getAttribute('name')) input.name = this.getAttribute('name')!
    this.appendChild(input)
    this.instance = attachToInput(input, this)
  }

  disconnectedCallback(): void {
    this.instance?.destroy()
    this.instance = null
  }
}

export function initDropin(): void {
  if (typeof customElements !== 'undefined' && !customElements.get('mapshq-autocomplete'))
    customElements.define('mapshq-autocomplete', MapsHQAutocompleteElement)

  if (typeof document === 'undefined') return
  const currentScript = document.currentScript as HTMLScriptElement | null
  const scriptKey = currentScript?.dataset?.key
  const scriptBase = currentScript?.dataset?.baseUrl

  const wire = () => {
    const inputs = document.querySelectorAll<HTMLInputElement>('input[data-mapshq-autocomplete]')
    for (const input of inputs) {
      if (AddressAutocomplete.for(input)) continue
      attachToInput(input, input, scriptKey, scriptBase)
    }
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', wire, { once: true })
  else
    wire()
}

initDropin()
