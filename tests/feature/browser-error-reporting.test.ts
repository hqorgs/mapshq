import { describe, expect, it } from 'bun:test'
import { resolveBrowserBugHqConfig } from '@stacksjs/error-handling'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { http } from '@stacksjs/testing'
import { resolve } from 'node:path'
import authConfig from '../../config/auth'
import monitoring from '../../config/monitoring'
import { scrubBrowserPayload, shouldDropBrowserError } from '../../app/Support/browserErrors'

describe('BugHQ browser error reporting (#101)', () => {
  it('filters extension errors, aborted typeahead requests, and opaque cross-origin noise', () => {
    expect(shouldDropBrowserError({ message: 'Script error.' })).toBe(true)
    expect(shouldDropBrowserError({ message: 'ResizeObserver loop completed with undelivered notifications.' })).toBe(true)
    expect(shouldDropBrowserError({ name: 'AbortError', message: 'The user aborted a request.' })).toBe(true)
    expect(shouldDropBrowserError({ message: 'boom', filename: 'chrome-extension://abc/inject.js' })).toBe(true)
    expect(shouldDropBrowserError({ message: 'Cannot read properties of undefined', filename: 'https://mapshq.org/assets/app.js' })).toBe(false)
  })

  it('scrubs API keys, bearer tokens, card numbers, and query parameters from messages and URLs', () => {
    const clean = scrubBrowserPayload({
      message: 'Failed with mapshq_sk_secret12345678 and Bearer tok_987654321 and 4111-1111-1111-1111',
      url: 'https://mapshq.org/dashboard/playground?q=10+downing+st&key=mapshq_pk_12345678',
      breadcrumbs: [{ message: 'fetch /v1/suggest?q=secret+address&key=mapshq_pk_12345678', url: 'https://api.mapshq.org/v1/suggest?q=foo' }],
    })
    expect(clean.message).not.toContain('mapshq_sk_secret12345678')
    expect(clean.message).not.toContain('tok_987654321')
    expect(clean.message).not.toContain('4111-1111-1111-1111')
    expect(clean.url).toBe('https://mapshq.org/dashboard/playground')
    expect(clean.breadcrumbs?.[0]?.message).toContain('[REDACTED]')
    expect(clean.breadcrumbs?.[0]?.url).toBe('https://api.mapshq.org/v1/suggest')
  })

  it('accepts valid browser errors and drops noise on POST /api/client-errors', async () => {
    const dropped = await http.post('/api/client-errors', {
      body: JSON.stringify({ name: 'AbortError', message: 'The user aborted a request.' }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(dropped.status).toBe(202)
    expect(await dropped.json()).toEqual({ accepted: false, dropped: true })

    const accepted = await http.post('/api/client-errors', {
      body: JSON.stringify({
        name: 'TypeError',
        message: 'Unexpected null in playground with mapshq_pk_abcdef123456',
        route: '/dashboard/playground',
        component: 'Playground',
      }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(accepted.status).toBe(202)
    expect(await accepted.json()).toEqual({ accepted: true })
  })

  it('redacts the keys we issue, whatever kind', () => {
    for (const prefix of Object.values(authConfig.apiKeys.prefixes)) {
      const key = `${prefix}AbCd1234efGH5678`
      const clean = scrubBrowserPayload({ message: `refused ${key}`, stack: `Error: ${key}\n    at x (https://mapshq.org/a.js?key=${key})` })
      expect(JSON.stringify(clean)).not.toContain('AbCd1234')
    }
  })

  it('reports uncaught browser errors in production with a browser key of its own, and nowhere without one', () => {
    const at = (environment: string, key?: string) => resolveBrowserBugHqConfig(
      { ...monitoring, browser: { bughq: { ...monitoring.browser.bughq, key } } },
      { env: { APP_ENV: environment, NODE_ENV: environment, BUGHQ_KEY: 'server-key' } },
    )
    const live = at('production', 'browser-key')
    expect(live?.key).toBe('browser-key')
    // A suggestion's button is an address: clicks and console lines are not recorded.
    expect(live?.autoInstrument).toMatchObject({ dom: false, console: false })
    expect(live?.captureConsole).toBe(false)
    expect(at('production')).toBeNull()
    expect(at('local', 'browser-key')).toBeNull()
  })
})

describe('the browser test error page (#101)', () => {
  it('is for staff, stays out of the navigation, and says when nothing would be reported', async () => {
    const file = resolve('resources/views/admin/browser-error.stx')
    expect(await Bun.file(file).text()).toContain(`definePageMeta({ middleware: ['auth', 'can:access-admin'] })`)
    expect(await Bun.file(resolve('resources/data/navigation.ts')).text()).not.toContain('browser-error')

    const html = await renderTemplate(file, { options: await loadStxConfig(), context: { params: {}, query: {} } })
    expect(html).toMatch(/data-admin="marker">maps-browser-test-[0-9a-f]{8}</)
    expect(html).toContain('data-admin="reporter-off"')
    expect(html).toContain('data-admin="throw"')
    expect(html).toContain('data-admin="reject"')
  })
})
