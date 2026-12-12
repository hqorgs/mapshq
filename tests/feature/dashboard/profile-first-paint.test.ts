import { afterEach, describe, expect, it } from 'bun:test'
import { createRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { clientData } from './client-data'

/**
 * The profile page opens on the signed-in person the server already knows
 * (#125, #130): their address is in the HTML, painted before any script runs,
 * instead of waiting for `GET /me`. The servers install `requestContext`; here
 * one is installed by hand, the way they do, for the render.
 */

const PAGE = 'resources/views/dashboard/settings/profile.stx'
const globals = globalThis as { requestContext?: unknown }

afterEach(() => {
  delete globals.requestContext
})

async function renderProfile(): Promise<string> {
  return await renderTemplate(PAGE, { options: await loadStxConfig(process.cwd()) })
}

function signedIn(user: Record<string, unknown> | null): void {
  globals.requestContext = createRequestContext(() => ({
    stxContext: { auth: { user, check: user !== null, guest: user === null, id: user ? 1 : null }, csrf: '', errors: {}, old: {}, notice: '', formError: '', env: 'testing' },
  }))
}

/** The opening tag of the profile's main panel. */
function readyPanel(html: string): string {
  const at = html.indexOf('data-profile="account"')
  const start = html.lastIndexOf('<div', at)
  return html.slice(start, html.indexOf('>', at) + 1)
}

describe('profile first paint (#125, #130)', () => {
  it('paints the signed-in person\'s address from the server', async () => {
    signedIn({ name: 'Ada Lovelace', email: 'ada@profile-first-paint.test' })
    const html = await renderProfile()

    expect(readyPanel(html)).toContain('x-no-cloak')
    expect(readyPanel(html)).not.toMatch(/\sx-cloak(?=[\s>])/)
    const sentence = html.slice(html.indexOf('You sign in with'), html.indexOf(', and it is where we send'))
    expect(sentence).toContain('>ada@profile-first-paint.test</strong>')
    expect(sentence).not.toContain('x-cloak')
    // The browser starts from the same person, so it does not ask `/me` again.
    expect((clientData(html).me as { email?: string } | null)?.email).toBe('ada@profile-first-paint.test')
  })

  it('leaves the panel for the browser to reveal when nobody is signed in to the render', async () => {
    signedIn(null)
    expect(readyPanel(await renderProfile())).not.toContain('x-no-cloak')
  })

  it('renders without a request at all', async () => {
    const html = await renderProfile()
    expect(readyPanel(html)).not.toContain('x-no-cloak')
    expect(html).toContain('data-profile="email"')
  })
})
