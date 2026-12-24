/**
 * Hosted drop-in MapsHQ address autocomplete script (#131).
 *
 * Built directly on `ts-maps/autocomplete` (`AddressAutocomplete`) and
 * `ts-maps/services` (`MapsHQGeocoder`), requiring no map and no framework.
 *
 * Supports two zero-build modes (with an API key, or keyless under the free
 * hourly public allowance — showing an inline signup prompt when rate-limited):
 *  1. `<mapshq-autocomplete data-key="mapshq_pk_..." data-countries="US,DE">`
 *  2. `<input data-mapshq-autocomplete data-field-city="#city" ...>`
 *
 * Fires bubbling `mapshq:select` (`{ detail: { result } }`) and
 * `mapshq:ratelimit` (`{ detail: { signupUrl, upgradeUrl, retryAfter, detail } }`).
 */

import type { AutofillMapping } from 'ts-maps/autocomplete'
import type { GeocoderOptions, GeocoderProvider, GeocodingResult } from 'ts-maps/services'
import { AddressAutocomplete } from 'ts-maps/autocomplete'
import listStyles from 'ts-maps/autocomplete.css' with { type: 'text' }
import { MapsHQGeocoder } from 'ts-maps/services'

interface RateLimitInfo {
  detail: string
  signupUrl: string
  upgradeUrl: string
  retryAfter?: number
}

function showRateLimitBanner(hostEl: HTMLElement, input: HTMLInputElement, info: RateLimitInfo): void {
  const existing = hostEl.querySelector<HTMLElement>('[data-mapshq-ratelimit]')
    ?? input.parentElement?.querySelector<HTMLElement>('[data-mapshq-ratelimit]')
  const banner = existing ?? document.createElement('div')
  banner.dataset.mapshqRatelimit = '1'
  banner.setAttribute('role', 'status')
  banner.style.marginTop = '6px'
  banner.style.padding = '8px 10px'
  banner.style.fontSize = '12px'
  banner.style.lineHeight = '1.4'
  banner.style.borderRadius = '6px'
  banner.style.border = '1px solid rgba(180, 83, 9, 0.35)'
  banner.style.background = 'rgba(254, 243, 199, 0.85)'
  banner.style.color = '#78350f'
  banner.textContent = `${info.detail} `

  const link = document.createElement('a')
  link.href = info.signupUrl
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.textContent = 'Get a free API key →'
  link.style.fontWeight = '600'
  link.style.color = 'inherit'
  link.style.textDecoration = 'underline'
  banner.appendChild(link)

  if (!existing) {
    if (hostEl === input && input.parentElement)
      input.insertAdjacentElement('afterend', banner)
    else
      hostEl.appendChild(banner)
  }
}

/** The keyless allowance answers `suggest` and `retrieve` only. */
function createKeylessProvider(baseUrl: string, onRateLimit: (info: RateLimitInfo) => void): GeocoderProvider {
  const base = baseUrl.replace(/\/$/, '')
  const handleStatus = async (res: Response): Promise<boolean> => {
    if (res.status !== 429) return res.ok
    let body: { detail?: string, signup_url?: string, upgrade_url?: string } = {}
    try {
      body = await res.json() as typeof body
    }
    catch {}
    const retryAfter = Number(res.headers.get('retry-after'))
    onRateLimit({
      detail: body.detail || 'Free hourly typeahead limit reached.',
      signupUrl: body.signup_url || 'https://mapshq.org/register',
      upgradeUrl: body.upgrade_url || 'https://mapshq.org/pricing',
      ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfter } : {}),
    })
    return false
  }

  const ask = async (path: string, params: Record<string, string | undefined>, signal?: AbortSignal): Promise<Array<GeocodingResult & { id?: string }>> => {
    const qs = new URLSearchParams()
    for (const [name, value] of Object.entries(params)) {
      if (value) qs.set(name, value)
    }
    const query = qs.toString()
    const res = await fetch(`${base}${path}${query ? `?${query}` : ''}`, { signal })
    if (!await handleStatus(res)) return []
    return (await res.json() as { results?: Array<GeocodingResult & { id?: string }> }).results ?? []
  }
  const suggest = (query: string, opts?: GeocoderOptions) => ask('/v1/suggest', {
    q: query,
    limit: opts?.limit ? String(opts.limit) : undefined,
    countries: opts?.countries?.join(','),
    language: opts?.language,
  }, opts?.signal)

  return {
    name: 'mapshq',
    autocomplete: true,
    search: suggest,
    async suggest(query, opts) {
      const results = await suggest(query, opts)
      return results.flatMap(result => (result.id ? [{ ...result, id: result.id }] : []))
    },
    async retrieve(id, opts) {
      return (await ask(`/v1/retrieve/${encodeURIComponent(id)}`, { language: opts?.language }, opts?.signal))[0] ?? null
    },
    async reverse() {
      throw new Error('Reverse geocoding needs a MapsHQ API key')
    },
  }
}

function readAutofillMapping(el: HTMLElement): AutofillMapping {
  const map: AutofillMapping = {}
  const d = el.dataset
  if (d.fieldLine1) map.line1 = d.fieldLine1
  if (d.fieldLine2) map.line2 = d.fieldLine2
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
  const { lat, lng } = result.center as { lat: number, lng: number }
  setVal(d.fieldLat, lat)
  setVal(d.fieldLng, lng)
}

function attachToInput(input: HTMLInputElement, hostEl: HTMLElement, fallbackKey?: string, fallbackBaseUrl?: string): AddressAutocomplete | null {
  const key = (hostEl.dataset.key || fallbackKey || '').trim()
  const baseUrl = hostEl.dataset.baseUrl || fallbackBaseUrl || 'https://api.mapshq.org'
  const countries = hostEl.dataset.countries
    ? hostEl.dataset.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
    : undefined
  const language = hostEl.dataset.language || undefined
  const minLength = hostEl.dataset.minLength ? Number(hostEl.dataset.minLength) : 2
  const placeholder = hostEl.dataset.placeholder || input.placeholder || 'Enter an address'

  const provider = key
    ? new MapsHQGeocoder({ apiKey: key, baseUrl })
    : createKeylessProvider(baseUrl, (info) => {
        showRateLimitBanner(hostEl, input, info)
        hostEl.dispatchEvent(new CustomEvent('mapshq:ratelimit', {
          bubbles: true,
          composed: true,
          detail: info,
        }))
      })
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

/** The suggestion list's styles, first in the head so that the page's own rules win. */
function addListStyles(nonce?: string): void {
  if (document.querySelector('style[data-mapshq-autocomplete-styles]')) return
  const style = document.createElement('style')
  style.dataset.mapshqAutocompleteStyles = ''
  if (nonce) style.nonce = nonce
  style.textContent = listStyles
  document.head.prepend(style)
}

export function initDropin(): void {
  if (typeof customElements !== 'undefined' && !customElements.get('mapshq-autocomplete'))
    customElements.define('mapshq-autocomplete', MapsHQAutocompleteElement)

  if (typeof document === 'undefined') return
  const currentScript = document.currentScript as HTMLScriptElement | null
  addListStyles(currentScript?.nonce)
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
