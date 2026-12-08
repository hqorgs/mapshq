import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { GlobalRegistrator } from 'very-happy-dom'
import { bootContractApp, routerFetch } from '../fixtures/contract'

/**
 * The quickstart's browser sample (#118, docs/examples/quickstart/autocomplete.ts)
 * in a DOM: ts-maps' AddressAutocomplete with MapsHQGeocoder, typing into a
 * field and picking a suggestion, answered by the local `/v1` router.
 *
 * The DOM's globals are registered for this file only, keeping the runtime's
 * own fetch, Request, Response, Headers and URL, which the router answers with.
 */

const KEEP = ['fetch', 'Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal'] as const
const kept = Object.fromEntries(KEEP.map(name => [name, (globalThis as Record<string, unknown>)[name]]))
let app: Awaited<ReturnType<typeof bootContractApp>>

beforeAll(async () => {
  app = await bootContractApp('docs-widget', 'docs widget')
  GlobalRegistrator.register()
  Object.assign(globalThis, kept)
}, 60_000)

afterAll(async () => {
  await GlobalRegistrator.unregister()
  Object.assign(globalThis, kept)
  await app.restore()
})

async function until<T>(read: () => T | undefined | null, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = read()
    if (value)
      return value
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timed out')
}

describe('quickstart widget sample (#118)', () => {
  it('suggests while typing and hands over the picked address', async () => {
    const { attachAddressAutocomplete } = await import('../../docs/examples/quickstart/autocomplete')
    const input = document.createElement('input')
    input.id = 'address'
    document.body.appendChild(input)

    const autocomplete = attachAddressAutocomplete(input, app.apiKey, { baseUrl: 'http://localhost', fetch: routerFetch })
    let picked: { text: string, properties?: Record<string, unknown> } | undefined
    autocomplete.on('select', ({ result }) => { picked = result })

    input.value = '1600 pennsylvania'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const row = await until(() => autocomplete.list.querySelector<HTMLElement>('[role="option"]'))
    expect(row.textContent).toContain('Pennsylvania Avenue NW')

    row.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const result = await until(() => picked)
    expect(result.text).toContain('1600 Pennsylvania Avenue NW')
    expect(result.properties?.confidence).toBe('rooftop')
    autocomplete.destroy()
  })
})
