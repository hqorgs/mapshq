import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/**
 * Dark mode (#130). Every colour a view uses comes from the tokens in
 * resources/assets/styles/tokens.css, which name each one for light and for
 * dark, so a page is right in both modes by construction. These hold that:
 * every token has both values, the pairs the token file promises meet their
 * contrast in both modes, and a view that reaches past the tokens for a
 * fixed palette colour says what that colour becomes in dark mode.
 */

const TOKENS = readFileSync(resolve('resources/assets/styles/tokens.css'), 'utf8')

/** The `--mhq-color-*` values in the first block whose selector is exactly `selector`. */
function block(selector: string): Record<string, string> {
  const start = TOKENS.search(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`, 'm'))
  if (start < 0)
    throw new Error(`tokens.css has no ${selector} block`)
  const body = TOKENS.slice(TOKENS.indexOf('{', start) + 1, TOKENS.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/--mhq-color-([\w-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)].map(([, name, value]) => [name!, value!.toLowerCase()]))
}

const light = block(':root')
const dark = block('.dark')

function luminance(hex: string): number {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map(c => c + c).join('')}` : hex
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(full.slice(at, at + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** WCAG 2.x contrast ratio of two colours. */
export function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}

describe('dark mode (#130)', () => {
  it('names every colour token for both modes', () => {
    expect(Object.keys(light).length).toBeGreaterThan(50)
    expect(Object.keys(light).filter(name => !(name in dark))).toEqual([])
    expect(Object.keys(dark).filter(name => !(name in light))).toEqual([])
  })

  describe.each([['light', light], ['dark', dark]] as const)('contrast in %s mode', (_, colors) => {
    // The promises the token file's header makes, held for every pair.
    const text = ['fg', 'fg-strong', 'fg-muted', 'fg-soft', 'link', 'danger-fg']
    for (const fg of text) {
      for (const bg of ['page', 'content', 'panel']) {
        it(`${fg} on ${bg} meets 4.5:1`, () => {
          expect(contrast(colors[fg]!, colors[bg]!)).toBeGreaterThanOrEqual(4.5)
        })
      }
    }
    for (const role of ['accent', 'info', 'success', 'warning', 'danger', 'secondary']) {
      it(`${role}-ink on ${role}-solid and ${role}-soft-ink on ${role}-soft meet 4.5:1`, () => {
        expect(contrast(colors[`${role}-ink`]!, colors[`${role}-solid`]!)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(colors[`${role}-soft-ink`]!, colors[`${role}-soft`]!)).toBeGreaterThanOrEqual(4.5)
      })
    }
    it('inverse-ink on inverse meets 4.5:1', () => {
      expect(contrast(colors['inverse-ink']!, colors.inverse!)).toBeGreaterThanOrEqual(4.5)
    })
    it('line-strong on panel meets 3:1 for control borders', () => {
      expect(contrast(colors['line-strong']!, colors.panel!)).toBeGreaterThanOrEqual(3)
    })
  })

  /*
   * A fixed palette utility (`text-red-700`, `bg-white`) is the same colour in
   * both modes, so it needs a `dark:` partner for the same property in the
   * same class list. A translucent one (`bg-red-500/10`) tints whatever is
   * under it and reads in both. A colour that must not change with the mode
   * is listed below with the reason.
   */
  const PALETTE = /^(?:(?:[\w-]+):)*(bg|text|border(?:-[trblxy])?|ring|fill|stroke|from|via|to|divide|outline|decoration|placeholder|caret|accent)-(white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})$/
  const FIXED: Record<string, string> = {
    // A QR code is read by a camera: dark modules on white, in either mode.
    'resources/views/dashboard/settings/security.stx bg-white': 'QR codes need a light quiet zone',
  }

  function sources(dir: string): string[] {
    return (readdirSync(resolve(dir), { recursive: true }) as string[]).map(String)
      .filter(file => /\.(?:stx|ts)$/.test(file))
      .map(file => join(dir, file))
  }

  it('gives every fixed palette colour in a view its dark-mode partner', () => {
    const problems: string[] = []
    for (const file of [...sources('resources/views'), ...sources('resources/components'), ...sources('resources/data')]) {
      const text = readFileSync(resolve(file), 'utf8')
      // Class lists in markup, and class strings kept in data and scripts.
      const lists = [
        ...[...text.matchAll(/\bclass\s*=\s*"([^"]*)"/g)].map(m => m[1]!),
        ...[...text.matchAll(/'([^'\n]*\b(?:bg|text|border)-[a-z]+-\d{2,3}\b[^'\n]*)'/g)].map(m => m[1]!),
      ]
      for (const list of lists) {
        const classes = list.split(/\s+/).filter(Boolean)
        for (const name of classes) {
          const match = PALETTE.exec(name)
          if (!match || name.startsWith('dark:') || name.includes('/'))
            continue
          const property = match[1]!
          if (classes.some(other => other.startsWith(`dark:${property}-`)))
            continue
          const where = `${relative(process.cwd(), resolve(file))} ${name}`
          if (!(where in FIXED))
            problems.push(`${where}  (in "${list.trim().slice(0, 100)}")`)
        }
      }
    }
    if (problems.length)
      throw new Error(`Fixed colours with no dark-mode partner; use a token (bg-danger-soft, text-accent-ink, …) or add dark:${'<property>'}-…:\n${[...new Set(problems)].join('\n')}`)
  })

  /*
   * A background utility naming no token draws nothing at all: `bg-canvas`
   * matched no rule, so 56 inputs showed the browser's own field colour in
   * place of `field`, mid-grey on a dark page. Every `bg-<name>` is a token, a
   * palette colour (held above) or one of the non-colour utilities.
   */
  const NOT_COLOURS = new Set(['transparent', 'current', 'inherit', 'none', 'fixed', 'local', 'scroll', 'cover', 'contain', 'auto', 'center', 'top', 'bottom', 'left', 'right', 'repeat', 'no-repeat', 'repeat-x', 'repeat-y', 'clip', 'origin', 'blend', 'gradient'])
  const TOKEN_NAMES = new Set(Object.keys(light))

  it('names a token in every background utility', () => {
    const unknown: string[] = []
    for (const file of [...sources('resources/views'), ...sources('resources/components'), ...sources('resources/data')]) {
      const text = readFileSync(resolve(file), 'utf8')
      for (const [, name] of text.matchAll(/(?:^|[\s"'`:])bg-([a-z][a-z0-9-]*)(?=[\s"'`/]|$)/gm)) {
        const base = name!.replace(/-(?:hover)$/, '')
        if (TOKEN_NAMES.has(name!) || TOKEN_NAMES.has(base) || NOT_COLOURS.has(name!.split('-')[0]!) || NOT_COLOURS.has(name!) || PALETTE.test(`bg-${name}`))
          continue
        unknown.push(`${relative(process.cwd(), resolve(file))} bg-${name}`)
      }
    }
    expect([...new Set(unknown)]).toEqual([])
  })

  /*
   * The same for text and borders: `border-border` drew every outline in the
   * text colour, and `text-on-accent` left a button's label in the page's.
   */
  it('names a token in every text and border utility', () => {
    const OTHER = /^(?:xs|sm|base|lg|xl|\dxl|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|transparent|current|inherit|none|solid|dashed|dotted|double|collapse|separate|\d+|[trblxyse](?:-.+)?|spacing-.+)$/
    const unknown: string[] = []
    for (const file of [...sources('resources/views'), ...sources('resources/components')].filter(name => name.endsWith('.stx'))) {
      const text = readFileSync(resolve(file), 'utf8').replace(/<style[\s\S]*?<\/style>/g, '')
      for (const [, list] of text.matchAll(/\s:?class(?:Name)?="([^"]*)"/g)) {
        for (const [, utility, name] of list!.matchAll(/(?:^|[\s'`:])(text|border)-([a-z][a-z0-9-]*)(?=[\s'`/]|$)/g)) {
          if (TOKEN_NAMES.has(name!) || OTHER.test(name!) || PALETTE.test(`${utility}-${name}`))
            continue
          unknown.push(`${relative(process.cwd(), resolve(file))} ${utility}-${name}`)
        }
      }
    }
    expect([...new Set(unknown)]).toEqual([])
  })

  it('draws every map and its controls dark when the page is dark, and follows a change', () => {
    for (const map of ['resources/components/CoverageMap.stx', 'resources/components/PlaygroundMap.stx', 'resources/components/LiveDemoController.ts']) {
      const source = readFileSync(resolve(map), 'utf8')
      expect(source).toMatch(/theme: (?:theme\(\)|colorMode\.isDark \? 'dark' : 'light'),\s+style: basemap\(\)/)
      expect(source).toMatch(/map\?\.setTheme\([^\n]+\)\n\s+map\?\.setStyle\(basemap\(\)\)/)
    }
  })
})
