import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseFrontmatter } from '@stacksjs/cms/blog'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { resetThrottle } from '@stacksjs/defaults/app/Middleware/Throttle'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { http } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { compareRefresh, dataRefreshes, recordDataRefresh } from '../../app/Changelog/data-refresh'
import { changelogFeed, changelogItems, changeText, parseTags, refreshSummary, unknownTags } from '../../app/Changelog/entries'
import CountryCoverage from '../../app/Models/CountryCoverage'
import IndexBuild from '../../app/Models/IndexBuild'
import { clearSignupForm, formOrigin, NEWSLETTER_LIST, signupForm } from '../../app/Support/newsletter'
import { activateRelease, readPointer } from '../../app/Search/release'

/**
 * The public changelog (#129): notes from content/changelog and a data-refresh
 * entry recorded when a release goes live, one list for the page and its RSS
 * feed, and the CommsHQ subscribe form beside them.
 */

async function seedBuild(release: string, rows: Array<{ country: string, level: string, addressPoints: number }>): Promise<void> {
  const build = await IndexBuild.create({ release, status: 'emitting', finishedAt: '2026-11-20 08:30:00' })
  for (const row of rows)
    await CountryCoverage.create({ indexBuildId: build.id, country: row.country, level: row.level, sources: JSON.stringify([]), addressPoints: row.addressPoints, streets: 0, places: 0, postcodes: 0 })
}

async function page(view: string, context: Record<string, unknown> = {}): Promise<{ status: number, html: string }> {
  const ctx: Record<string, unknown> = { params: {}, query: {}, ...context }
  const html = await renderTemplate(resolve('resources/views', view), { options: await loadStxConfig(), context: ctx })
  return { status: Number(ctx.__stxResponseStatus ?? 200), html }
}

function note(dir: string, slug: string, frontmatter: Record<string, string>, body: string): void {
  const head = Object.entries(frontmatter).map(([k, v]) => `${k}: ${v}`).join('\n')
  writeFileSync(join(dir, `${slug}.md`), `---\n${head}\n---\n\n${body}\n`)
}

describe('changelog (#129)', () => {
  const pointerBefore = config.mapshq.release.pointer
  const keyBefore = config.services.commshq.key
  const urlBefore = config.app.url
  const scratch = mkdtempSync(join(tmpdir(), 'changelog-'))

  beforeAll(async () => {
    await refreshDatabase()
    resetThrottle()
    await bootAppListeners()
    config.mapshq.release.pointer = join(scratch, 'current.json')
    await seedBuild('cl-r1', [
      { country: 'FR', level: 'rooftop', addressPoints: 26_000_000 },
      { country: 'US', level: 'rooftop', addressPoints: 90_000_000 },
      { country: 'GB', level: 'street', addressPoints: 0 },
    ])
    await seedBuild('cl-r2', [
      { country: 'FR', level: 'rooftop', addressPoints: 26_520_000 },
      { country: 'US', level: 'rooftop', addressPoints: 90_000_000 },
      { country: 'DE', level: 'rooftop', addressPoints: 21_000_000 },
    ])
  }, 120_000)

  afterAll(() => {
    config.mapshq.release.pointer = pointerBefore
    config.services.commshq.key = keyBefore
    config.app.url = urlBefore
    clearSignupForm()
  })

  describe('data refreshes', () => {
    it('records the first release going live, through the release:activated listener', async () => {
      await activateRelease('cl-r1', join(scratch, 'cl-r1'))
      expect(readPointer()?.release).toBe('cl-r1')
      const [first] = await dataRefreshes()
      expect(first?.release).toBe('cl-r1')
      expect(first?.previousRelease).toBeNull()
      expect(first?.addressPoints).toBe(116_000_000)
      expect(first?.countries.map(c => [c.country, c.change])).toEqual([['FR', 'added'], ['GB', 'added'], ['US', 'added']])
      expect(refreshSummary(first!)).toBe('First data release: 116,000,000 address points across 3 countries.')
    })

    it('compares the next release with the one it replaced, country by country', async () => {
      await activateRelease('cl-r2', join(scratch, 'cl-r2'))
      const [latest] = await dataRefreshes()
      expect(latest?.release).toBe('cl-r2')
      expect(latest?.previousRelease).toBe('cl-r1')
      const byCode = Object.fromEntries(latest!.countries.map(c => [c.country, c]))
      expect(byCode.FR).toMatchObject({ change: 'changed', previousAddressPoints: 26_000_000, addressPoints: 26_520_000, name: 'France' })
      expect(changeText(byCode.FR!)).toBe('+2%')
      expect(byCode.US?.change).toBe('unchanged')
      expect(byCode.DE).toMatchObject({ change: 'added', previousAddressPoints: null, name: 'Germany' })
      expect(byCode.GB).toMatchObject({ change: 'removed', level: null, previousLevel: 'street' })
      expect(refreshSummary(latest!)).toBe('3 countries changed (France +2%, Germany new, United Kingdom removed). 137,520,000 address points across 3 countries.')
    })

    it('writes one entry per release: loading the live release again, or recording twice, adds nothing', async () => {
      await activateRelease('cl-r2', join(scratch, 'cl-r2'))
      expect(await recordDataRefresh({ release: 'cl-r2', previous: 'cl-r1', activatedAt: new Date().toISOString() })).toBeNull()
      const rows = await db.selectFrom('changelog_entries').select(['release']).execute()
      expect(rows.map(r => r.release).sort()).toEqual(['cl-r1', 'cl-r2'])
    })

    it('records nothing for a release without a recorded build', async () => {
      await activateRelease('cl-unknown', join(scratch, 'cl-unknown'))
      expect((await dataRefreshes()).map(r => r.release)).not.toContain('cl-unknown')
      await activateRelease('cl-r2', join(scratch, 'cl-r2'))
    })

    it('marks a level change as a change even when the counts hold', () => {
      const [fr] = compareRefresh([{ country: 'FR', level: 'rooftop', address_points: 10 }], [{ country: 'FR', level: 'street', address_points: 10 }])
      expect(fr?.change).toBe('changed')
    })
  })

  describe('entries', () => {
    const root = mkdtempSync(join(tmpdir(), 'changelog-root-'))
    const dir = join(root, 'content/changelog')

    beforeAll(() => {
      mkdirSync(dir, { recursive: true })
      // After both refreshes, so it sorts first.
      note(dir, 'sdk-react', { title: 'React hooks', date: '2099-01-02', description: 'useSuggest for React.', tags: 'SDK, api' }, 'Install it with `bun add`.\n\n<script>alert(1)</script>')
      note(dir, 'old-note', { title: 'Old note', date: '2000-01-01', description: 'Long ago.', tags: '[Dashboard]' }, 'Hello.')
      note(dir, 'draft-note', { title: 'Not yet', date: '2099-01-01', draft: 'true' }, 'Secret.')
    })

    it('merges notes and refreshes newest first, leaving drafts out', async () => {
      const items = await changelogItems({ root })
      expect(items.map(i => i.id)).toEqual(['sdk-react', 'data-cl-r2', 'data-cl-r1', 'old-note'])
      const [react] = items
      expect(react).toMatchObject({ kind: 'note', title: 'React hooks', summary: 'useSuggest for React.', tags: ['API', 'SDK'], day: 'January 2, 2099' })
      // HTML in a note shows as text.
      expect(react!.html).toContain('<code>bun add</code>')
      expect(react!.html).not.toContain('<script>')
      expect(items.find(i => i.id === 'data-cl-r2')).toMatchObject({ kind: 'data', tags: ['Data'], title: 'Data refresh: release cl-r2' })
      expect(items.find(i => i.id === 'data-cl-r2')!.refresh!.changed.map(c => c.country)).toEqual(['FR', 'DE', 'GB'])
    })

    it('reads tags case-insensitively, keeping only the known ones', () => {
      expect(parseTags('sdk, API, Weather')).toEqual(['API', 'SDK'])
      expect(parseTags(undefined)).toEqual([])
      expect(unknownTags('sdk, API, Weather')).toEqual(['Weather'])
    })

    it('feeds the same entries as RSS, each linking to its anchor', async () => {
      const xml = changelogFeed(await changelogItems({ root }), 'https://mapshq.org/')
      expect(xml).toContain('<title>MapsHQ changelog</title>')
      expect(xml).toContain('https://mapshq.org/changelog#sdk-react')
      expect(xml).toContain('https://mapshq.org/changelog#data-cl-r2')
      expect(xml).toContain('<category>SDK</category>')
      expect(xml).not.toContain('draft-note')
    })
  })

  describe('the notes in content/changelog', () => {
    const files = readdirSync(resolve('content/changelog')).filter(f => f.endsWith('.md'))

    it('has at least one published note', () => {
      expect(files.length).toBeGreaterThan(0)
    })

    for (const file of files) {
      it(`${file} has a title, a date, a description and only known tags`, () => {
        const { data, body } = parseFrontmatter(readFileSync(resolve('content/changelog', file), 'utf8'))
        expect(data.title?.length ?? 0).toBeGreaterThan(0)
        expect(Number.isNaN(Date.parse(data.date ?? ''))).toBe(false)
        expect(data.description?.length ?? 0).toBeGreaterThan(20)
        expect(parseTags(data.tags).length).toBeGreaterThan(0)
        expect(unknownTags(data.tags)).toEqual([])
        expect(body.trim().length).toBeGreaterThan(0)
      })
    }
  })

  describe('page and feed', () => {
    beforeEach(() => {
      config.services.commshq.key = undefined
      clearSignupForm()
    })

    it('renders every entry with its anchor, tags and refresh table, and links the feed', async () => {
      const { status, html } = await page('changelog.stx')
      expect(status).toBe(200)
      expect(html).toContain('id="api-v1"')
      expect(html).toContain('id="data-cl-r2"')
      expect(html).toContain('data-tag="SDK"')
      expect(html).toMatch(/data-changelog="countries"[\s\S]*data-country="DE"/)
      expect(html).toContain('href="/coverage/fr"')
      expect(html).toContain('href="/changelog/feed.xml"')
      expect(html).toContain('<link rel="canonical" href="https://')
      // No CommsHQ key: no form.
      expect(html).not.toContain('data-subscribe')
    })

    it('serves the feed from the API and maps it onto the site path', async () => {
      expect(config.server.rewrites?.['/changelog/feed.xml']).toBe('/api/changelog/feed.xml')
      const res = await http.get('/api/changelog/feed.xml')
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('application/rss+xml')
      const xml = await res.text()
      expect(xml).toContain('/changelog#api-v1')
      expect(xml).toContain('/changelog#data-cl-r2')
    })
  })

  describe('subscribe form', () => {
    const ok = (submitUrl: string) => async () => ({ ok: true as const, status: 200, data: { id: 'f1', submitUrl, audienceId: 'a1' } })

    beforeEach(() => {
      clearSignupForm()
      config.app.url = 'https://mapshq.org'
      config.services.commshq.key = 'commshq_test_key'
    })

    it('is absent without a CommsHQ key or an https origin', async () => {
      let calls = 0
      const provision = async () => {
        calls++
        return await ok('https://commshq.org/forms/f1/submit')()
      }
      config.services.commshq.key = undefined
      expect(await signupForm({ provision })).toBeNull()
      clearSignupForm()
      config.services.commshq.key = 'commshq_test_key'
      config.app.url = 'mapshq.localhost'
      expect(formOrigin('http://mapshq.localhost')).toBeNull()
      config.app.url = 'http://localhost:3000'
      expect(await signupForm({ provision })).toBeNull()
      expect(calls).toBe(0)
    })

    it('provisions the form for the site origin once and remembers it', async () => {
      const asked: unknown[] = []
      const provision = async (input: unknown) => {
        asked.push(input)
        return await ok('https://commshq.org/forms/f1/submit')()
      }
      expect(await signupForm({ provision })).toEqual({ submitUrl: 'https://commshq.org/forms/f1/submit' })
      expect(await signupForm({ provision, now: Date.now() + 86_400_000 })).toEqual({ submitUrl: 'https://commshq.org/forms/f1/submit' })
      expect(asked).toEqual([{ origin: 'https://mapshq.org', listName: NEWSLETTER_LIST }])
    })

    it('leaves the form out when CommsHQ refuses, and asks again after five minutes', async () => {
      let calls = 0
      const refuse = async () => {
        calls++
        return { ok: false as const, status: 409, error: 'This app\'s signup form is not active.' }
      }
      const now = Date.now()
      expect(await signupForm({ provision: refuse, now })).toBeNull()
      expect(await signupForm({ provision: refuse, now: now + 60_000 })).toBeNull()
      expect(calls).toBe(1)
      expect(await signupForm({ provision: ok('https://commshq.org/forms/f2/submit'), now: now + 5 * 60_000 })).toEqual({ submitUrl: 'https://commshq.org/forms/f2/submit' })
    })

    it('posts the email address straight to CommsHQ', async () => {
      await signupForm({ provision: ok('https://commshq.org/forms/f1/submit') })
      const { html } = await page('changelog.stx')
      expect(html).toMatch(/<form method="post" action="https:\/\/commshq\.org\/forms\/f1\/submit"[^>]*data-subscribe/)
      expect(html).toMatch(/<input[^>]*name="email"[^>]*type="email"[^>]*required/)
    })
  })
})
