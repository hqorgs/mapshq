import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * What the serve-path interaction audit (scripts/validate-interactions.ts)
 * found, kept as plain-text contracts so they hold without a browser.
 */
const read = (file: string): string => readFileSync(resolve(file), 'utf8')
const TOKENS_CSS = read('resources/assets/styles/tokens.css')
const HEAD = read('resources/partials/head.stx')

const WEB_STX_FILES = [
  ...new Glob('resources/components/**/*.stx').scanSync('.'),
  ...new Glob('resources/views/**/*.stx').scanSync('.'),
].filter(file => !file.includes('/native/')).sort()

describe('cascade layers', () => {
  // stx writes ts-maps/styles.css as a vendor layer ahead of tokens.css, and
  // the first mention of a layer fixes its place: vendor came first and lost
  // to the reset, so the map's own hovers and the compass needle fell to it.
  it('are ordered in the head before any stylesheet, as tokens.css orders them', () => {
    const statement = '@layer tc-base, mhq-base, vendor;'
    expect(TOKENS_CSS).toContain(statement)
    expect(HEAD).toContain(`<style>${statement}</style>`)
    const markup = HEAD.slice(HEAD.indexOf('</script>'))
    expect(markup.indexOf(statement)).toBeLessThan(markup.search(/<link\b/))
  })
})

describe('ts-maps controls', () => {
  it('ease over the site timing with the same properties ts-maps animates', () => {
    expect(TOKENS_CSS).toContain('.tsmap-bar a, .tsmap-container a.tsmap-popup-close-button { transition: background-color 150ms ease-in-out, color 150ms ease-in-out; }')
    expect(TOKENS_CSS).toContain('.tsmap-control-layers-toggle, .tsmap-control-layers label { transition: background-color 150ms ease-in-out; }')
  })
})

describe('the shared Switch', () => {
  it('rings its track on hover of the row or the track, never while disabled', () => {
    expect(TOKENS_CSS).toContain('label:has(> button[role="switch"]:not(.stx-mac-switch)) { transition: color 150ms ease-in-out; }')
    expect(TOKENS_CSS).toContain('button[role="switch"][data-stx-native-host-root]:not(.stx-mac-switch) { transition: background-color 150ms ease-in-out, box-shadow 150ms ease-in-out; }')
    expect(TOKENS_CSS).toMatch(/label:hover > button\[role="switch"\]\[data-stx-native-host-root\]:not\(\.stx-mac-switch, :disabled\),\s*button\[role="switch"\]\[data-stx-native-host-root\]:not\(\.stx-mac-switch, :disabled\):hover \{ box-shadow:/)
  })
})

describe('disabled framework buttons', () => {
  // The reset form's submit stays disabled until an address is typed, and the
  // framework Button's hover shadow fired on it anyway.
  it('lie flat, at rest and on hover', () => {
    expect(TOKENS_CSS).toMatch(/\[data-dashboard-button\]:is\(:disabled, \[aria-disabled="true"\]\),\s*\[data-dashboard-button\]:is\(:disabled, \[aria-disabled="true"\]\):hover \{ box-shadow: none; \}/)
  })
})

describe('buttons that can be disabled', () => {
  // A disabled button that still lifts, darkens or deepens its shadow on hover
  // reads as live. Every hover and press utility on one waits for :enabled.
  it('scope every static hover and press utility to enabled', () => {
    const offenders: string[] = []
    for (const file of WEB_STX_FILES) {
      for (const tag of read(file).match(/<button\b[^>]*>/gs) ?? []) {
        if (!/(\s|:)disabled[=\s>]/.test(tag)) continue
        const cls = tag.match(/(?<![:\w-])class="([^"]*)"/)?.[1] ?? ''
        for (const token of cls.split(/\s+/)) {
          const variants = token.split(':').slice(0, -1)
          if (variants.some(v => v === 'enabled' || v === 'disabled' || v.startsWith('group') || v.startsWith('peer'))) continue
          if (variants.includes('hover') || variants.includes('active')) offenders.push(`${file}: ${token}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('the theme gallery code tabs', () => {
  it('say which one is open', () => {
    const themes = read('resources/views/themes.stx')
    expect(themes).toContain(`:aria-pressed="codeTab() === 'snippet' ? 'true' : 'false'"`)
    expect(themes).toContain(`:aria-pressed="codeTab() === 'json' ? 'true' : 'false'"`)
  })
})

describe('the interaction audit', () => {
  it('has a script, and reads an empty aria-current as not current', () => {
    expect(read('package.json')).toContain('"interactions:validate": "bun scripts/validate-interactions.ts"')
    expect(read('scripts/validate-interactions.ts')).toContain('[aria-current]:not([aria-current="false"], [aria-current=""])')
  })
})
