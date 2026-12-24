import { existsSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { emailChangeUrl } from '@stacksjs/auth'
import auth from '../../config/auth'
import server from '../../config/server'

// The site's process renders pages and answers any GET it does not forward with
// its own 404, so an address on this origin that the API answers has to be
// forwarded: a provider's callback (#73), the links we email (#258).
const forwarded = (path: string): boolean =>
  server.proxy.paths.some(exact => exact === path) || server.proxy.prefixes.some(prefix => path.startsWith(prefix))

describe('confirming an address from the link in the mail (#258)', () => {
  // The sign-up link is held to the same rule in tests/feature/auth/registration.test.ts, on the mail itself.
  it('forwards both links', () => {
    expect(forwarded(new URL(emailChangeUrl('token'), 'https://mapshq.org').pathname)).toBe(true)
    expect(forwarded('/verify-email/1/token')).toBe(true)
  })

  it('leaves the pages they land on to the site', () => {
    for (const { redirectTo } of [auth.emailVerification, auth.emailChange]) {
      expect(forwarded(redirectTo)).toBe(false)
      expect(existsSync(`resources/views${redirectTo}.stx`)).toBe(true)
    }
  })
})

describe('signing in with a provider on the site origin (#73)', () => {
  it('forwards where the button goes and where the provider returns', () => {
    for (const provider of ['github', 'google']) {
      expect(forwarded(`/auth/${provider}`)).toBe(true)
      expect(forwarded(`/auth/${provider}/callback`)).toBe(true)
    }
    expect(forwarded('/auth/passkeys')).toBe(true)
  })

  it('shadows no page of the site', () => {
    expect(readdirSync('resources/views')).not.toContain('auth')
    expect(forwarded('/login')).toBe(false)
  })
})
