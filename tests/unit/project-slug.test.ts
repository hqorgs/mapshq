import { describe, expect, it } from 'bun:test'
import { legacyProjectSlug, projectSlug } from '../../app/Support/projects'

/**
 * A project's slug goes in URLs, so it holds letters, digits and hyphens only.
 * It used to keep whatever `slugify` keeps by default, `!`, `*`, `(`, `'`, `:`
 * and `@` among them.
 */
describe('project slugs', () => {
  it('makes a URL-safe slug from a name', () => {
    expect(projectSlug('Store Locator')).toBe('store-locator')
    expect(projectSlug('  Maps & Routes  ')).toBe('maps-and-routes')
    expect(projectSlug('Shop (EU): v2!')).toBe('shop-eu-v2')
    expect(projectSlug('!!!')).toBe('project')
    expect(projectSlug('x'.repeat(300)).length).toBeLessThanOrEqual(100)
    for (const name of ['Shop (EU): v2!', 'a@b*c', 'it\'s here', 'Ünïcode Näme', 'trailing---'])
      expect(projectSlug(name)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })

  it('agrees with the old rule for a plain name, so nothing stored moves', () => {
    for (const name of ['Store Locator', 'checkout', 'Staging 2', 'my-app'])
      expect(projectSlug(name)).toBe(legacyProjectSlug(name))
  })
})
