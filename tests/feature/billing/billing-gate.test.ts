import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'

/**
 * The billing page asks for its first `/api/billing` answer while it renders
 * (#123, #130, app/Billing/page-gate.ts): a member the API turns away gets the
 * reason in the HTML, painted before any script runs, and the browser starts
 * from the server's answer instead of asking again.
 *
 * The API here is a stand-in that records what reached it, so the test sees the
 * request the page made on the visitor's behalf.
 */

interface Seen { path: string, cookie: string | null, accept: string | null, dest: string | null }

let answer: { status: number, body: unknown } = { status: 403, body: {} }
const seen: Seen[] = []
let api: ReturnType<typeof Bun.serve>
let previousApiUrl: string | undefined

beforeAll(() => {
  api = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      seen.push({ path: new URL(req.url).pathname, cookie: req.headers.get('cookie'), accept: req.headers.get('accept'), dest: req.headers.get('sec-fetch-dest') })
      return Response.json(answer.body, { status: answer.status })
    },
  })
  previousApiUrl = process.env.API_URL
  process.env.API_URL = `http://127.0.0.1:${api.port}`
})

afterAll(() => {
  api.stop(true)
  if (previousApiUrl === undefined)
    delete process.env.API_URL
  else
    process.env.API_URL = previousApiUrl
})

async function renderBilling(request?: Request): Promise<string> {
  seen.length = 0
  const context = request ? { __stxServeContext: { url: request.url, path: '/dashboard/billing', search: '', host: 'mapshq.test', cookieHeader: request.headers.get('cookie') ?? '', cookies: {}, ip: '', locale: null, params: {}, method: 'GET', request } } : {}
  return await renderTemplate('resources/views/dashboard/billing.stx', { options: await loadStxConfig(process.cwd()), context })
}

function pageRequest(): Request {
  // As a browser tab sends it: a document navigation.
  return new Request('http://mapshq.test/dashboard/billing', { headers: { 'cookie': 'stacks_session=abc%2Fdef; theme=dark', 'accept': 'text/html', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'upgrade-insecure-requests': '1' } })
}

/** The forbidden panel's markup, opening tag to its close. */
function forbiddenPanel(html: string): string {
  const start = html.lastIndexOf('<div', html.indexOf('data-billing="forbidden"'))
  return html.slice(start, html.indexOf('</div>', start) + '</div>'.length)
}

/** The opening tag holding `marker`, as an attribute or as the text just after it. */
function openingTag(markup: string, marker: string): string {
  const at = markup.indexOf(marker)
  const start = markup.lastIndexOf('<', at)
  return markup.slice(start, markup.indexOf('>', start) + 1)
}

describe('billing page gate (#123, #130)', () => {
  it('asks the API as the visitor and paints its refusal before any script runs', async () => {
    answer = { status: 403, body: { error: 'Forbidden', message: 'Your role cannot manage billing.', status: 403 } }
    const panel = forbiddenPanel(await renderBilling(pageRequest()))

    // Sent as the page's fetch, not as the navigation it came from.
    expect(seen).toEqual([{ path: '/api/billing', cookie: 'stacks_session=abc%2Fdef; theme=dark', accept: 'application/json', dest: 'empty' }])
    const open = openingTag(panel, 'data-billing="forbidden"')
    expect(open).toContain('x-no-cloak')
    expect(open).not.toMatch(/\sx-cloak(?=[\s>])/)
    expect(panel).toContain('Your role cannot manage billing.')
    // The sentence, not the status name beside it.
    expect(panel).not.toContain('>Forbidden<')
    expect(openingTag(panel, 'Only your team')).toContain('x-no-cloak')
    // No next step of their own, so the link stays hidden until hydration says otherwise.
    expect(openingTag(panel, 'data-billing="next-step"')).not.toContain('x-no-cloak')
  })

  it('sends a new owner to verify their email, without blaming their role', async () => {
    // The body the framework's `verified` middleware answers with.
    answer = { status: 403, body: { error: 'Forbidden', message: 'Your email address is not verified.', status: 403, details: { code: 'email_not_verified', resend_url: '/email/verification-notification' } } }
    const panel = forbiddenPanel(await renderBilling(pageRequest()))
    expect(panel).toContain('Verify your email address to continue.')
    expect(openingTag(panel, 'Only your team')).not.toContain('x-no-cloak')
    const link = openingTag(panel, 'data-billing="next-step"')
    expect(link).toContain('x-no-cloak')
    expect(link).toContain('href="/email/verify"')
    expect(panel).toContain('Send it again')
  })

  it('links a team that has not accepted the terms to them, in the HTML', async () => {
    answer = { status: 403, body: { error: 'Your team has not accepted the current terms.', code: 'terms_not_accepted', accept_url: '/legal/accept' } }
    const panel = forbiddenPanel(await renderBilling(pageRequest()))

    expect(panel).toContain('Your team has not accepted the current terms.')
    const link = openingTag(panel, 'Review and accept the terms')
    expect(link).toContain('x-no-cloak')
    expect(link).toContain('href="/legal/accept?return=%2Fdashboard%2Fbilling"')
  })

  it('hands the plan to the browser and keeps the refusal panel hidden', async () => {
    answer = { status: 200, body: { data: { plan: 'pro', status: 'active', price: 'mapshq_pro_monthly', ends_at: null, pending_change: null, prices: ['mapshq_pro_monthly'] } } }
    const html = await renderBilling(pageRequest())

    expect(seen.map(request => request.path)).toEqual(['/api/billing'])
    expect(openingTag(forbiddenPanel(html), 'data-billing="forbidden"')).not.toContain('x-no-cloak')
    // The plan crosses to the browser in the page payload, so it is not asked for again.
    expect(html).toMatch(/plan\\?":\\?"pro\\?"/)
  })

  it('leaves the browser to ask when the API answers anything else', async () => {
    answer = { status: 500, body: { error: 'boom' } }
    const html = await renderBilling(pageRequest())

    expect(seen).toHaveLength(1)
    expect(openingTag(forbiddenPanel(html), 'data-billing="forbidden"')).not.toContain('x-no-cloak')
    expect(html).not.toContain('boom')
  })

  it('asks nothing in a render with no request', async () => {
    const html = await renderBilling()

    expect(seen).toHaveLength(0)
    expect(openingTag(forbiddenPanel(html), 'data-billing="forbidden"')).not.toContain('x-no-cloak')
  })
})
