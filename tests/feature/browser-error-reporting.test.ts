import { describe, expect, it } from 'bun:test'
import { http } from '@stacksjs/testing'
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
      message: 'Failed with mhq_sk_secret12345678 and Bearer tok_987654321 and 4111-1111-1111-1111',
      url: 'https://mapshq.org/dashboard/playground?q=10+downing+st&key=mhq_pk_12345678',
      breadcrumbs: [{ message: 'fetch /v1/suggest?q=secret+address&key=mhq_pk_12345678', url: 'https://api.mapshq.org/v1/suggest?q=foo' }],
    })
    expect(clean.message).not.toContain('mhq_sk_secret12345678')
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
        message: 'Unexpected null in playground with mhq_pk_abcdef123456',
        route: '/dashboard/playground',
        component: 'Playground',
      }),
      headers: { 'Content-Type': 'application/json' },
    })
    expect(accepted.status).toBe(202)
    expect(await accepted.json()).toEqual({ accepted: true })
  })
})
