import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Keyboard use of every page (#225). Each layout has a bar 4rem high stuck to
 * the top, so without an offset the control a visitor tabs back to scrolls to a
 * place under it (WCAG 2.2, 2.4.11 Focus Not Obscured).
 */
const VIEWS = resolve('resources/views')
const layouts = readdirSync(join(VIEWS, 'layouts')).filter(file => file.endsWith('.stx'))
const sources = ['resources/views', 'resources/components'].flatMap(root =>
  (readdirSync(resolve(root), { recursive: true }) as string[])
    .map(String)
    .filter(file => /\.(?:stx|ts)$/.test(file))
    .map(file => join(root, file)))

describe('keyboard and motion (#225)', () => {
  it('keeps what takes the focus clear of the bar at the top', () => {
    const pages = layouts.map(file => ({ file, text: readFileSync(join(VIEWS, 'layouts', file), 'utf8') })).filter(({ text }) => text.includes('<main'))
    expect(pages.length).toBeGreaterThanOrEqual(4)
    expect(pages.filter(({ text }) => !/<html[^>]*\bscroll-pt-20\b/.test(text)).map(({ file }) => file)).toEqual([])
  })

  it('offers a way past the navigation on each of them', () => {
    for (const file of layouts) {
      const text = readFileSync(join(VIEWS, 'layouts', file), 'utf8')
      if (text.includes('<main'))
        expect(text, file).toMatch(/<a href="#main"[^>]*focus:not-sr-only[^>]*>(?:Skip to content|\{\{ tr\.t\(.common\.skip_to_content.\) \}\})<\/a>[\s\S]*<main id="main" tabindex="-1"/)
    }
  })

  it('never scrolls smoothly without asking whether the visitor wants less motion', () => {
    const smooth = sources.filter(file => /behavior: 'smooth'/.test(readFileSync(file, 'utf8')))
    expect(smooth).toEqual([])
  })
})
