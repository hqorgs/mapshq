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
import type { GeocodingResult } from 'ts-maps/services'
import { AddressAutocomplete } from 'ts-maps/autocomplete'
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

function createKeylessProvider(baseUrl: string, onRateLimit: (info: RateLimitInfo) => void) {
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

  return {
    async suggest(query: string, opts?: { limit?: number, countries?: string[], language?: string, signal?: AbortSignal }): Promise<GeocodingResult[]> {
      const qs = new URLSearchParams({ q: query })
      if (opts?.limit) qs.set('limit', String(opts.limit))
      if (opts?.countries?.length) qs.set('countries', opts.countries.join(','))
      if (opts?.language) qs.set('language', opts.language)
      const res = await fetch(`${base}/v1/suggest?${qs.toString()}`, { signal: opts?.signal })
      if (!await handleStatus(res)) return []
      const data = await res.json() as { results?: GeocodingResult[] }
      return data.results ?? []
    },
    async search(query: string, opts?: { limit?: number, countries?: string[], language?: string, signal?: AbortSignal }): Promise<GeocodingResult[]> {
      return this.suggest(query, opts)
    },
    async retrieve(id: string, opts?: { language?: string, signal?: AbortSignal }): Promise<GeocodingResult | null> {
      const qs = new URLSearchParams()
      if (opts?.language) qs.set('language', opts.language)
      const suffix = qs.toString() ? `?${qs.toString()}` : ''
      const res = await fetch(`${base}/v1/retrieve/${encodeURIComponent(id)}${suffix}`, { signal: opts?.signal })
      if (!await handleStatus(res)) return null
      const data = await res.json() as { results?: GeocodingResult[] }
      return data.results?.[0] ?? null
    },
  }
}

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
  const key = (hostEl.dataset.key || fallbackKey || '').trim()
  const baseUrl = hostEl.dataset.baseUrl || fallbackBaseUrl || 'https://api.mapshq.org'
  const countries = hostEl.dataset.countries
    ? hostEl.dataset.countries.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)
    : undefined
  const language = hostEl.dataset.language || undefined
  const minLength = hostEl.dataset.minLength ? Number(hostEl.dataset.minLength) : 2
  const placeholder = hostEl.dataset.placeholder || input.placeholder || 'Enter an address'

  const provider = key
    ? new MapsHQGeocoder({ apiKey: key, endpoint: baseUrl })
    : createKeylessProvider(baseUrl, (info) => {
        showRateLimitBanner(hostEl, input, info)
        hostEl.dispatchEvent(new CustomEvent('mapshq:ratelimit', {
          bubbles: true,
          composed: true,
          detail: info,
        }))
      })
  const ac = new AddressAutocomplete(input, {
    provider: provider as never,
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
