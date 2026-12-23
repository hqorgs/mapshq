import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import server from '../../config/server'

// The site's process renders pages and answers any GET it does not forward with
// its own 404, so a provider's callback has to be forwarded to the API (#73).
const forwarded = (path: string): boolean =>
  server.proxy.paths.some(exact => exact === path) || server.proxy.prefixes.some(prefix => path.startsWith(prefix))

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
