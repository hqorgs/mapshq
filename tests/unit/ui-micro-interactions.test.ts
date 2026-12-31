import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CSSGenerator, defaultConfig } from '@stacksjs/ts-css/engine'

const TOKENS_CSS = readFileSync(resolve('resources/assets/styles/tokens.css'), 'utf8')
const HOME_CSS = readFileSync(resolve('resources/assets/styles/home.css'), 'utf8')

const WEB_STX_FILES = [
  ...new Glob('resources/components/**/*.stx').scanSync('.'),
  ...new Glob('resources/views/**/*.stx').scanSync('.'),
].filter(file => !file.startsWith('resources/views/native/')).sort()

const CSS_MANAGED_INTERACTIVE_RE = /\b(?:rex-pill|hero-brand|hero-install-chip|hb-tab-link|site-footer-link|site-features-link|showcase-play)\b/

describe('Web UI micro-interaction contracts', () => {
  it('defines 150ms ease-in-out tokens, base interactive transitions, disabled suppression, and reduced-motion guard in tokens.css', () => {
    expect(TOKENS_CSS).toContain('--mhq-duration-fast: 150ms')
    expect(TOKENS_CSS).toContain('--mhq-ease-standard: ease-in-out')
    expect(TOKENS_CSS).toContain('--mhq-shadow-cta-hover:')
    expect(TOKENS_CSS).toContain('@layer mhq-base')
    expect(TOKENS_CSS).toContain('transition-property: color, background-color, border-color, opacity, box-shadow, transform, text-decoration-color, filter;')
    expect(TOKENS_CSS).toContain('transition-duration: var(--mhq-duration-fast);')
    expect(TOKENS_CSS).toContain('transition-timing-function: var(--mhq-ease-standard);')
    expect(TOKENS_CSS).toContain('button:disabled')
    expect(TOKENS_CSS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(/[\u2013\u2014]/.test(TOKENS_CSS)).toBe(false)
  })

  it('enforces 150ms ease-in-out Apple/Rex hover, active press, disabled suppression, and reduced-motion rules in home.css', () => {
    expect(HOME_CSS).toContain('.rex-pill--primary:hover')
    expect(HOME_CSS).toContain('filter: brightness(1.06)')
    expect(HOME_CSS).toContain('transform: translateY(-1px)')
    expect(HOME_CSS).toContain('.rex-pill--primary:active')
    expect(HOME_CSS).toContain('.rex-pill--ghost:active')
    expect(HOME_CSS).toContain('transform: translateY(0) scale(0.985)')
    expect(HOME_CSS).toContain('.rex-pill:disabled')
    expect(HOME_CSS).toContain('.rex-pill--ghost:hover')
    expect(HOME_CSS).toContain('.hb-tab-link:hover')
    expect(HOME_CSS).toContain('text-decoration-color: currentColor')
    expect(HOME_CSS).toContain('transform: translateX(2px)')
    expect(HOME_CSS).toContain('transition: none !important')
    expect(/[\u2013\u2014]/.test(HOME_CSS)).toBe(false)
  })

  it('pairs every hover: utility across all web STX components and views with 150ms ease-in-out transitions and motion-reduce support', () => {
    const missingTransition: string[] = []
    const missingDuration: string[] = []
    const missingEase: string[] = []
    const missingReducedMotion: string[] = []

    for (const file of WEB_STX_FILES) {
      const content = readFileSync(resolve(file), 'utf8')
      const tagRe = /<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/gs
      let match: RegExpExecArray | null
      while ((match = tagRe.exec(content)) !== null) {
        const tag = match[0]
        if (!/\bhover:/.test(tag))
          continue
        if (!/\btransition-(?:colors|ui|transform|opacity)\b/.test(tag))
          missingTransition.push(`${file}: ${tag.slice(0, 120)}`)
        if (!/\bduration-150\b/.test(tag))
          missingDuration.push(`${file}: ${tag.slice(0, 120)}`)
        if (!/\bease-in-out\b/.test(tag))
          missingEase.push(`${file}: ${tag.slice(0, 120)}`)
        if (!/\bmotion-reduce:transition-none\b/.test(tag))
          missingReducedMotion.push(`${file}: ${tag.slice(0, 120)}`)
      }
    }

    expect(missingTransition, `hover: elements missing transition-*:\n${missingTransition.join('\n')}`).toEqual([])
    // transition-all also eases width, height and padding; transition-ui is
    // the same 150ms ease-in-out over paint and short motion only.
    const transitionAll = WEB_STX_FILES.filter(file => /\btransition-all\b/.test(readFileSync(resolve(file), 'utf8')))
    expect(transitionAll, 'transition-all is back; write transition-ui').toEqual([])
    expect(missingDuration, `hover: elements missing duration-150:\n${missingDuration.join('\n')}`).toEqual([])
    expect(missingEase, `hover: elements missing ease-in-out:\n${missingEase.join('\n')}`).toEqual([])
    expect(missingReducedMotion, `hover: elements missing motion-reduce:transition-none:\n${missingReducedMotion.join('\n')}`).toEqual([])
  })

  it('covers every styled interactive tag across web STX files with 150ms ease-in-out transitions and disabled pointer suppression', () => {
    const uncoveredTags: string[] = []
    const missingDisabledGuard: string[] = []

    for (const file of WEB_STX_FILES) {
      const content = readFileSync(resolve(file), 'utf8')
      const tagRe = /<(?:a|button|summary|DropdownButton|DropdownItem)\b[^>]*>/gs
      let match: RegExpExecArray | null
      while ((match = tagRe.exec(content)) !== null) {
        const tag = match[0]
        if (!/\bclass(?:Name)?=/.test(tag))
          continue
        if (/\bsr-only\b/.test(tag) || CSS_MANAGED_INTERACTIVE_RE.test(tag))
          continue
        if (!/\bduration-150\b/.test(tag) || !/\bease-in-out\b/.test(tag) || !/\bmotion-reduce:transition-none\b/.test(tag))
          uncoveredTags.push(`${file}: ${tag.slice(0, 120)}`)
        if (tag.startsWith('<button') && /:disabled=/.test(tag) && !/\bdisabled:pointer-events-none\b/.test(tag))
          missingDisabledGuard.push(`${file}: ${tag.slice(0, 120)}`)
      }
    }

    expect(uncoveredTags, `interactive tags missing 150ms transitions:\n${uncoveredTags.join('\n')}`).toEqual([])
    expect(missingDisabledGuard, `disabled buttons missing disabled:pointer-events-none:\n${missingDisabledGuard.join('\n')}`).toEqual([])
  })

  it('generates valid CSS rules via @stacksjs/ts-css/engine for every micro-interaction utility class used', () => {
    const utilities = [
      'transition-colors',
      'transition-all',
      'transition-transform',
      'transition-opacity',
      'duration-150',
      'ease-in-out',
      'motion-reduce:transition-none',
      'hover:-translate-y-px',
      'hover:brightness-105',
      'hover:shadow-sm',
      'hover:shadow-md',
      'active:translate-y-0',
      'active:scale-[0.985]',
      'group-hover:translate-x-0.5',
      'group-hover:scale-[1.03]',
      'disabled:pointer-events-none',
      'underline-offset-4',
      'decoration-transparent',
      'hover:decoration-current',
    ]

    for (const utility of utilities) {
      const generator = new CSSGenerator({ ...defaultConfig, preflights: [] })
      generator.generate(utility)
      const css = generator.toCSS().trim()
      expect(css.length, `ts-css failed to generate CSS for "${utility}"`).toBeGreaterThan(0)
    }
  })
})
