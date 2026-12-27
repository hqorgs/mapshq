import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { paletteFor } from '@stacksjs/stx/native/desktop'
import { contrast, dashboardThemes, themesCss, themeTokens, toRgb } from '../../app/Support/dashboard-themes'

const read = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
const COLOURS = [...read('resources/assets/styles/tokens.css').split('.dark {')[0]!.matchAll(/--mhq-color-([\w-]+):/g)].map(([, name]) => name!)

/** Dashboard themes (#234): each one names every colour and keeps the contrast tokens.css promises. */
describe('dashboard themes', () => {
  it('offers the whole shared catalogue', () => {
    expect(dashboardThemes('light')).toHaveLength(14)
    expect(dashboardThemes('dark')).toHaveLength(27)
  })

  it('has a committed stylesheet that matches the catalogue (bun scripts/build-dashboard-themes.ts)', () => {
    expect(read('resources/assets/styles/dashboard-themes.css') === themesCss()).toBe(true)
  })

  it('applies to the dashboard only', () => {
    const selectors = themesCss().split('\n').filter(line => line.startsWith('html'))
    expect(selectors).toHaveLength(41)
    expect(selectors.every(line => line.includes(`[data-area='dashboard']`))).toBe(true)
  })

  it('draws the focus ring in the theme\'s accent, which every theme keeps readable', () => {
    const [, rule] = /@layer mhq-base \{\s*:focus-visible \{([^}]*)\}/.exec(read('resources/assets/styles/tokens.css')) ?? []
    expect(rule).toContain('outline: 2px solid var(--mhq-color-accent)')
  })

  it('puts the reset first and imported stylesheets last, so ts-maps can draw its compass (#404)', () => {
    const [, order] = /^@layer ([^;{]+);/m.exec(read('resources/assets/styles/tokens.css')) ?? []
    expect(order).toBe('tc-base, mhq-base, vendor')
  })

  it('converts Display P3 to sRGB', () => {
    expect(toRgb('color(display-p3 1 1 1)').map(c => Math.round(c * 255))).toEqual([255, 255, 255])
    expect(toRgb('#0d7377').map(c => Math.round(c * 255))).toEqual([13, 115, 119])
    // Glacier Mint's canvas, whose sRGB value the catalogue also gives.
    const { terminalBackground, backgroundHex } = paletteFor('light', 'glacier-mint')
    toRgb(terminalBackground).forEach((channel, i) => expect(Math.abs(channel - toRgb(backgroundHex)[i]!)).toBeLessThan(0.01))
  })

  for (const scheme of ['light', 'dark'] as const) {
    for (const { id, name } of dashboardThemes(scheme)) {
      it(`${name} (${scheme}) names every colour and keeps its contrast`, () => {
        const colors = themeTokens(scheme, paletteFor(scheme, id))
        expect(Object.keys(colors).sort()).toEqual([...COLOURS].sort())
        const low: string[] = []
        const need = (fg: string, bg: string, ratio: number): void => {
          const actual = contrast(colors[fg]!, colors[bg]!)
          if (actual < ratio)
            low.push(`${fg} on ${bg}: ${actual.toFixed(2)}`)
        }
        for (const bg of ['page', 'content', 'panel']) {
          for (const fg of ['fg', 'fg-strong', 'fg-muted', 'fg-soft', 'link', 'link-hover', 'danger-fg', 'accent', 'info', 'success', 'warning', 'danger'])
            need(fg, bg, 4.5)
        }
        for (const role of ['accent', 'info', 'success', 'warning', 'danger', 'secondary']) {
          need(`${role}-ink`, `${role}-solid`, 4.5)
          need(`${role}-ink`, `${role}-solid-hover`, 4.5)
          need(`${role}-soft-ink`, `${role}-soft`, 4.5)
        }
        need('inverse-ink', 'inverse', 4.5)
        need('line-strong', 'panel', 3)
        expect(low).toEqual([])
      })
    }
  }
})
