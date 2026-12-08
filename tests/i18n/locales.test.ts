import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { installRequestContext } from '@stacksjs/config'
import { loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { locales, resolveLocale, translator } from '../../app/Support/i18n'
import site from '../../site.config'

/**
 * Translations (#130). English and German carry the same keys, every key the
 * code asks for exists, and a page rendered in German shows none of the
 * English it replaces. Pages translated so far: the home page, with the site
 * header and footer every marketing page shares.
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
    for (const match of source.matchAll(/\btr\.t\(\s*'([a-z][\w.]*)'/g)) keys.add(match[1]!)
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
  return keys
}

/** Renders `view` as a request routed to `locale`, the way `buddy serve` installs it. */
async function render(view: string, locale: string): Promise<string> {
  installRequestContext(() => ({ locale, path: locale === 'en' ? '/' : `/${locale}/` }))
  const html = await renderTemplate(resolve('resources/views', view), {
    options: await loadStxConfig(),
    context: { __stx_strict_hydration: true },
  })
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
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
    expect(text.match(/\b(?:home|nav|header|footer|common)\.[a-z_]+(?:\.[a-z_]+)*\b/g)).toBeNull()

    const leftovers = [...en]
      .filter(([key, english]) => /^(?:home|nav|header|footer|common)\./.test(key) && english !== de.get(key) && /\s/.test(english))
      .map(([, english]) => english.replace(/\{\w+\}/g, '').trim())
      .filter(english => english.length > 6 && text.includes(english))
    expect(leftovers).toEqual([])
    expect(text).toContain(de.get('home.hero.title')!)
    expect(text).toContain(de.get('footer.tagline')!)
  }, 60_000)

  it('still renders English at the default locale', async () => {
    const text = await render('index.stx', 'en')
    expect(text).toContain(en.get('home.hero.title')!)
    expect(text).not.toContain(de.get('home.hero.title')!)
  }, 60_000)
})
