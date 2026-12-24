import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GlobalRegistrator } from 'very-happy-dom'
import searchConfig from '../../config/search-engine'
import { bootContractApp, routerFetch } from '../fixtures/contract'

/**
 * The hosted drop-in script (#131) on the form its guide shows
 * (examples/html-form/index.html), answered by the local `/v1` router. It runs
 * the file that is served, as a plain `<script>` would: the source it is built
 * from can work while the file does not parse.
 */

const KEEP = ['Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal'] as const
const kept = Object.fromEntries([...KEEP, 'fetch'].map(name => [name, (globalThis as Record<string, unknown>)[name]]))
const { protocol, host, port } = searchConfig.typesense!
const searchEngine = `${protocol}://${host}:${port}/`
const requested: string[] = []
let app: Awaited<ReturnType<typeof bootContractApp>>

beforeAll(async () => {
  app = await bootContractApp('dropin-widget', 'drop-in widget')
  GlobalRegistrator.register()
  Object.assign(globalThis, kept, {
    fetch: ((input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      // The app runs in this process too, and indexes its own models: that is not the widget asking.
      if (url.startsWith(searchEngine))
        return (kept.fetch as typeof fetch)(input, init)
      requested.push(url)
      return routerFetch(input, init)
    }) as typeof fetch,
  })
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

describe('hosted drop-in autocomplete (#131)', () => {
  it('fills the fields of the guide\'s form from the picked address', async () => {
    const page = readFileSync(join(import.meta.dir, '../../examples/html-form/index.html'), 'utf8')
    document.body.innerHTML = page.match(/<form>.*<\/form>/s)![0]
    const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!
    const input = field('address')
    input.dataset.key = app.apiKey
    input.dataset.baseUrl = 'http://localhost'

    // eslint-disable-next-line no-new-func
    new Function(readFileSync(join(import.meta.dir, '../../public/assets/autocomplete.js'), 'utf8'))()
    // Its list is styled without the page doing anything, by rules the page's own come after.
    expect(document.head.firstElementChild!.textContent).toContain('.tsmap-ac-list')

    let picked: { text: string } | undefined
    document.addEventListener('mapshq:select', (event) => { picked = (event as CustomEvent).detail.result })

    input.value = '1600 pennsylvania'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const row = await until(() => document.querySelector<HTMLElement>('[role="option"]'))
    row.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }))
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect((await until(() => picked)).text).toContain('1600 Pennsylvania Avenue NW')
    expect(field('address').value).toBe('1600 Pennsylvania Avenue NW')
    expect(field('city').value).toBe('Washington')
    expect(field('postcode').value).toBe('20500')
    expect(field('country').value.toUpperCase()).toBe('US')
    // `data-base-url` is where every request goes.
    expect(requested.length).toBeGreaterThan(1)
    expect(requested.every(url => url.startsWith('http://localhost/v1/'))).toBe(true)
  })
})
