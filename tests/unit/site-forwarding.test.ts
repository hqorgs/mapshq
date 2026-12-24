import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { Glob } from 'bun'
import { describe, expect, it } from 'bun:test'
import { emailChangeUrl } from '@stacksjs/auth'
import { isApiBoundRequest, resolveApiProxyRules } from '@stacksjs/server'
import auth from '../../config/auth'
import server from '../../config/server'
import { settingsApi } from '../../resources/components/SettingsApi'

// The site's process renders pages and answers any GET it does not forward with
// its own 404, so an address on this origin that the API answers has to be
// forwarded: a provider's callback (#73), the links we email (#258), what the
// dashboard reads (#260). Asked of the framework's own rules, defaults included.
const rules = resolveApiProxyRules(server.proxy, { viewsDir: 'resources/views' })
const forwarded = (path: string): boolean => isApiBoundRequest(new Request(`https://mapshq.org${path}`), path, rules)

/** Every address a page reads with a plain `call('/...')` or `fetch('/...')`, so with GET. */
function pageReads(): string[] {
  const reads = new Set<string>()
  for (const file of new Glob('resources/**/*.{stx,ts}').scanSync('.')) {
    for (const [, path, rest] of readFileSync(file, 'utf8').matchAll(/\b(?:call|fetch)\(['"`](\/[^'"`?$]*)[^'"`]*['"`]([^\n]*)/g)) {
      if (!/^,\s*(?:'(?:POST|PUT|PATCH|DELETE)'|\{\s*$)/.test(rest!) && !/method:/.test(rest!))
        reads.add(path!)
    }
  }
  return [...reads].sort()
}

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

describe('what the signed-in pages read (#260)', () => {
  it('forwards every read of the settings pages', () => {
    const reads = [settingsApi.me(), settingsApi.sessions(), settingsApi.socialAccounts(), settingsApi.notifications()]
    for (const { method, path } of reads) {
      expect(method).toBe('GET')
      expect({ path, forwarded: forwarded(path) }).toEqual({ path, forwarded: true })
    }
  })

  it('forwards every address a page reads directly', () => {
    const reads = pageReads()
    expect(reads).toContain('/me')
    expect(reads).toContain('/auth/passkeys')
    expect(reads.filter(path => !forwarded(path))).toEqual([])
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
