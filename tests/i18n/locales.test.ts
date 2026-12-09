import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { refreshDatabase } from '@stacksjs/testing/database'
import { locales, resolveLocale, translator } from '../../app/Support/i18n'
import { GROUPS, LEVEL_ORDER } from '../../resources/data/coverage'
import { FEATURES, METERS, PLAN_KEYS } from '../../resources/data/pricing'
import site from '../../site.config'

/**
 * Translations (#130). English and German carry the same keys, every key the
 * code asks for exists, and a page rendered in German shows none of the
 * English it replaces. Pages translated so far: the home page and the pricing
 * page, with the layout, site header and footer every marketing page shares.
 */

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string')
      out.set(path, value)
    else
      for (const [k, v] of flatten(value, path)) out.set(k, v)
  }
  return out
}

/**
 * English strings under `prefixes` that a German page still shows: those with
 * a translation that differs, more than one word, and longer than six
 * characters once placeholders are taken out.
 */
function englishLeftIn(text: string, prefixes: string[]): string[] {
  const under = new RegExp(`^(?:${prefixes.join('|')})\\.`)
  return [...en]
    .filter(([key, english]) => under.test(key) && !awaitingStx(key) && english !== de.get(key) && /\s/.test(english))
    .flatMap(([, english]) => english.split(/\{\w+\}/).map(part => part.trim()))
    .filter(english => english.length > 6 && /\s/.test(english) && text.includes(english))
}

const messages = Object.fromEntries(locales.map(code => [code, flatten(Bun.YAML.parse(readFileSync(resolve('locales', `${code}.yml`), 'utf8')) as Tree)]))
const en = messages.en!
const de = messages.de!

/** Every file under `dir` with one of `extensions`. */
function files(dir: string, extensions: string[]): string[] {
  return (readdirSync(resolve(dir), { recursive: true }) as string[]).map(String)
    .filter(file => extensions.some(ext => file.endsWith(ext)))
    .map(file => join(dir, file))
}

/** Keys the code names literally: `tr.t('…')`, and `key: '…'` in the navigation. */
function keysInCode(): Set<string> {
  const keys = new Set<string>()
  for (const file of [...files('resources', ['.stx', '.ts']), ...files('app', ['.ts'])]) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/\btr\.(?:t|rich)\(\s*'([a-z][\w.]*)'/g)) keys.add(match[1]!)
    // The pricing page's links: `link(href, 'key')`.
    for (const match of source.matchAll(/\blink\(\s*'[^']*',\s*'([a-z][\w.]*)'\)/g)) keys.add(match[1]!)
    for (const match of source.matchAll(/\btr\.t\(\s*([a-z]+\s*\?\s*'[\w.]+'\s*:\s*'[\w.]+')/g)) {
      for (const key of match[1]!.matchAll(/'([\w.]+)'/g)) keys.add(key[1]!)
    }
  }
  const navigation = readFileSync('resources/data/navigation.ts', 'utf8')
  for (const match of navigation.matchAll(/\bkey: '([\w.]+)'/g)) keys.add(match[1]!)
  // `home.levels.${level}.label` and `.description`, for each coverage level.
  for (const level of ['rooftop', 'street', 'place']) {
    keys.add(`home.levels.${level}.label`)
    keys.add(`home.levels.${level}.description`)
  }
  // resources/data/pricing.ts names these by the plan, meter and feature keys.
  for (const plan of PLAN_KEYS) keys.add(`pricing.plans.${plan}.description`)
  for (const meter of METERS) keys.add(`pricing.meters.${meter}`)
  for (const feature of FEATURES) keys.add(`pricing.features.${feature}`)
  // resources/data/coverage.ts names the levels and the matrix groups.
  for (const level of LEVEL_ORDER) {
    keys.add(`coverage.levels.${level}.label`)
    keys.add(`coverage.levels.${level}.description`)
  }
  for (const group of Object.values(GROUPS)) keys.add(`coverage.groups.${group}`)
  return keys
}

/**
 * stx components that write words of their own take them as props, and the
 * installed release may predate a prop the page passes: it then writes its
 * English default. Those strings are left out of the leftover check until the
 * release that takes them is installed, found by reading the component.
 */
function componentSource(file: string): string {
  return readFileSync(join(resolve('node_modules/@stacksjs/components/src/ui'), file), 'utf8')
}
const stxTakes = {
  pricingLabels: componentSource('pricing/pricing.ts').includes('export function pricingLabels'),
  themeToggleLabel: componentSource('theme-toggle/ThemeToggle.stx').includes('$props.label'),
  // Segments drawn on the server (stacksjs/stx b8075427f33); before that the
  // billing-period toggle's words reach the page only once a browser runs.
  serverSegments: componentSource('segmented-control/SegmentedControl.stx').includes('serverSegments'),
}
const awaitingStx = (key: string): boolean =>
  (!stxTakes.pricingLabels && key.startsWith('pricing.labels.'))
  || (!stxTakes.themeToggleLabel && key === 'theme.label')

/** Renders `view` as a request routed to `locale`, the way `buddy serve` installs it. */
async function render(view: string, locale: string): Promise<string> {
  installRequestContext(() => ({ locale, path: locale === 'en' ? '/' : `/${locale}/` }))
  const html = await renderTemplate(resolve('resources/views', view), {
    options: await loadStxConfig(),
    context: { __stx_strict_hydration: true },
  })
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<pre[\s\S]*?<\/pre>/g, ' ')
    // What a screen reader says counts too: accessible names and titles, kept as text.
    .replace(/<[^>]*>/g, tag => ` ${[...tag.matchAll(/\s(?:aria-label|title|alt|placeholder)="([^"]*)"/g)].map(m => m[1]).join(' ')} `)
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
}

describe('locales (#130)', () => {
  it('serves the locales it has strings for', () => {
    expect([...locales]).toEqual(site.i18n.locales)
    expect(site.i18n.defaultLocale).toBe('en')
    for (const code of locales)
      expect(messages[code]!.size).toBeGreaterThan(50)
  })

  it('gives English and German the same keys, none of them empty', () => {
    expect([...de.keys()].sort()).toEqual([...en.keys()].sort())
    for (const [code, table] of Object.entries(messages)) {
      for (const [key, value] of table)
        expect(value.trim(), `${code} ${key}`).not.toBe('')
    }
  })

  it('keeps every placeholder in the translation', () => {
    for (const [key, english] of en) {
      const wanted = [...english.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
      const german = [...de.get(key)!.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
      expect(german, key).toEqual(wanted)
    }
  })

  it('has a string for every key the code asks for', () => {
    const missing = [...keysInCode()].filter(key => !en.has(key))
    expect(missing).toEqual([])
  })

  it('picks the locale from the request, and English otherwise', async () => {
    installRequestContext(() => ({ locale: 'de' }))
    expect((await translator()).locale).toBe('de')
    installRequestContext(() => ({ locale: 'fr' }))
    expect((await translator()).locale).toBe('en')

    expect(resolveLocale('de')).toBe('de')
    expect(resolveLocale('de-AT')).toBe('de')
    expect(resolveLocale('DE')).toBe('de')
    expect(resolveLocale('fr')).toBe('en')
    expect(resolveLocale(null)).toBe('en')
    expect(resolveLocale(undefined)).toBe('en')
  })

  it('formats numbers, money and country names for the locale', async () => {
    const english = await translator('en')
    const german = await translator('de')
    expect([english.count(10000), english.money(29), english.money(1.5)]).toEqual(['10,000', '$29', '$1.50'])
    expect(german.count(10000)).toBe('10.000')
    expect(german.money(1.5)).toMatch(/^1,50\s\$$/)
    expect(german.country('US')).toBe('Vereinigte Staaten')
    expect(german.t('home.cta.body', { sessions: '1', requests: '2', price: '0 $' })).toBe('1 Sitzungen und 2 Anfragen im Monat für 0 $.')
  })

  /*
   * The acceptance check: the German home page, header and footer included,
   * shows no English it has a translation for, and no raw key.
   */
  it('renders the home page in German with no English left', async () => {
    const text = await render('index.stx', 'de')
    expect(text.match(/\b(?:home|nav|header|footer|common|theme)\.[a-z_]+(?:\.[a-z_]+)*\b/g)).toBeNull()
    expect(englishLeftIn(text, ['home', 'nav', 'header', 'footer', 'common', 'theme'])).toEqual([])
    expect(text).toContain(de.get('home.hero.title')!)
    expect(text).toContain(de.get('footer.tagline')!)
    expect(text).toContain(de.get('common.skip_to_content')!)
    expect(text).toContain(de.get('theme.dark')!)
  }, 60_000)

  it('renders the pricing page in German with no English left', async () => {
    const text = await render('pricing.stx', 'de')
    expect(text.match(/\b(?:pricing|nav|header|footer|common|theme)\.[a-z_]+(?:\.[a-z_]+)*\b/g)).toBeNull()
    expect(englishLeftIn(text, ['pricing', 'nav', 'header', 'footer', 'common', 'theme'])).toEqual([])
    for (const key of ['pricing.heading', 'pricing.plans.pro.description', 'pricing.features.sso', 'pricing.faq.cancel_a', 'pricing.calculator.sessions'])
      expect(text).toContain(de.get(key)!)
    // Numbers and money in German: grouping with points, the dollar sign after.
    expect(text).toContain('100.000 Typeahead-Sitzungen und 100.000 Anfragen im Monat')
    expect(text).toContain('1,50 $ je 1.000')
    expect(text).toContain('80 % und 100 %')
    if (stxTakes.pricingLabels) {
      for (const key of ['pricing.labels.not_included', 'pricing.labels.per_month'])
        expect(text).toContain(de.get(key)!)
      if (stxTakes.serverSegments)
        expect(text).toContain(de.get('pricing.labels.monthly')!)
    }
  }, 60_000)

  /*
   * A page on the marketing layout either reads its words through the
   * translator or declares `englishOnly`, which makes the layout say so on
   * another locale and mark the content `lang="en"`. A new page cannot stay
   * English without saying it.
   */
  it('translates every marketing page, or says it is in English only', async () => {
    const pages = files('resources/views', ['.stx']).filter(file => readFileSync(file, 'utf8').includes("@extends('default')"))
    expect(pages.length).toBeGreaterThan(10)
    const silent = pages.filter((file) => {
      const source = readFileSync(file, 'utf8')
      return !source.includes('await translator()') && !/\bconst englishOnly = true\b/.test(source)
    })
    expect(silent).toEqual([])

    const securityDe = await render('security.stx', 'de')
    expect(securityDe).toContain(de.get('security.page_title')!)
    expect(securityDe).not.toContain(de.get('common.english_only')!)

    await refreshDatabase()
    for (const [view, prefix, headingKey] of [
      ['attributions.stx', 'attributions', 'attributions.heading'],
      ['changelog.stx', 'changelog', 'changelog.heading'],
      ['blog.stx', 'blog', 'blog.heading'],
      ['email/verify.stx', 'verify_email', 'verify_email.verified_heading'],
      ['cli/connect.stx', 'cli_connect', 'cli_connect.signed_out_heading'],
      ['legal/accept.stx', 'legal_accept', 'legal_accept.heading'],
    ] as const) {
      const rendered = await render(view, 'de')
      expect(rendered).toContain(de.get(headingKey)!)
      expect(rendered).not.toContain(de.get('common.english_only')!)
      expect(englishLeftIn(rendered, [prefix])).toEqual([])
    }

    const german = await render('legal/sla.stx', 'de')
    expect(german).toContain(de.get('common.english_only')!)
    const english = await render('legal/sla.stx', 'en')
    expect(english).not.toContain(en.get('common.english_only')!)

    // Framework auth pages render in German via stacksjs/stacks#3661 auth.* translations (#71, #130).
    for (const [view, titleKey] of [
      ['login.stx', 'auth.login.title'],
      ['register.stx', 'auth.register.title'],
      ['forgot-password.stx', 'auth.forgotPassword.title'],
      ['password/reset/[token].stx', 'auth.resetPassword.title'],
    ] as const) {
      const rendered = await render(view, 'de')
      expect(rendered).toContain(de.get(titleKey)!)
      expect(rendered).not.toContain(de.get('common.english_only')!)
    }
  }, 60_000)

  it('still renders the pricing page in English at the default locale', async () => {
    const text = await render('pricing.stx', 'en')
    expect(text).toContain(en.get('pricing.heading')!)
    expect(text).toContain('$1.50 per 1,000')
    expect(text).toContain('80% and 100%')
    expect(text).not.toContain(de.get('pricing.heading')!)
  }, 60_000)

  it('still renders English at the default locale', async () => {
    const text = await render('index.stx', 'en')
    expect(text).toContain(en.get('home.hero.title')!)
    expect(text).not.toContain(de.get('home.hero.title')!)
  }, 60_000)
})
