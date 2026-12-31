import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { installRequestContext } from '@stacksjs/config'
import { injectConfigHeadTags, injectCss, loadStxConfig, renderTemplate } from '@stacksjs/stx'
import { closeSharedBrowsers, findChrome, launch, navigate } from '@stacksjs/testing/browser'
import type { Cdp, LaunchedChrome } from '@stacksjs/testing/browser'

const CHROME = findChrome()
const describeBrowser = CHROME ? describe : describe.skip

interface StyleSnapshot {
  transitionDuration: string
  transitionTimingFunction: string
  backgroundColor: string
  borderColor: string
  color: string
  transform: string
  boxShadow: string
  filter: string
  textDecorationColor: string
}

async function renderView(viewPath: string, routePath: string): Promise<string> {
  const cfg = await loadStxConfig()
  installRequestContext(() => ({ locale: 'en', path: routePath }))
  const raw = await renderTemplate(resolve(viewPath), {
    options: cfg,
    context: { __stx_strict_hydration: true },
  })
  const withHead = injectConfigHeadTags(raw, cfg.app?.head)
  return injectCss(withHead, process.cwd())
}

async function evalJson<T>(cdp: Cdp, expression: string): Promise<T> {
  const res = await cdp.send('Runtime.evaluate', {
    expression: `JSON.stringify(${expression})`,
    returnByValue: true,
    awaitPromise: true,
  }) as { result?: { value?: string }, exceptionDetails?: { text?: string } }
  if (res.exceptionDetails)
    throw new Error(`Browser eval failed: ${res.exceptionDetails.text ?? 'unknown error'}`)
  return JSON.parse(String(res.result?.value ?? 'null')) as T
}

async function snapshotElement(cdp: Cdp, selector: string, pseudoClasses: string[] = []): Promise<StyleSnapshot> {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 }) as { root: { nodeId: number } }
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector }) as { nodeId: number }
  expect(nodeId, `selector not found in DOM: ${selector}`).toBeGreaterThan(0)

  await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: pseudoClasses })
  try {
    return await evalJson<StyleSnapshot>(cdp, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      // Flush style so Chrome starts any CSS transitions, then finish them deterministically.
      void el.offsetHeight;
      for (const anim of el.getAnimations()) anim.finish();
      const cs = getComputedStyle(el);
      return {
        transitionDuration: cs.transitionDuration,
        transitionTimingFunction: cs.transitionTimingFunction,
        backgroundColor: cs.backgroundColor,
        borderColor: cs.borderColor,
        color: cs.color,
        transform: cs.transform,
        boxShadow: cs.boxShadow,
        filter: cs.filter,
        textDecorationColor: cs.textDecorationColor,
      };
    })()`)
  }
  finally {
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
    await evalJson(cdp, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el) {
        void el.offsetHeight;
        for (const anim of el.getAnimations()) anim.finish();
      }
      return true;
    })()`)
  }
}

async function setColorScheme(cdp: Cdp, mode: 'light' | 'dark'): Promise<void> {
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: mode },
      { name: 'prefers-reduced-motion', value: 'no-preference' },
    ],
  })
  await evalJson(cdp, `(() => {
    document.documentElement.classList.toggle('dark', ${mode === 'dark'});
    return document.documentElement.classList.contains('dark');
  })()`)
}

describeBrowser('Headless Chromium hover and transition verification (light + dark)', () => {
  let server: ReturnType<typeof Bun.serve> | null = null
  let baseUrl = ''
  let chrome: LaunchedChrome | null = null
  const pages = new Map<string, string>()

  beforeAll(async () => {
    pages.set('/', await renderView('resources/views/index.stx', '/'))
    pages.set('/pricing', await renderView('resources/views/pricing.stx', '/pricing'))
    pages.set('/features', await renderView('resources/views/features/index.stx', '/features'))

    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(req) {
        const { pathname } = new URL(req.url)
        const html = pages.get(pathname)
        if (html)
          return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })

        if (pathname.startsWith('/assets/styles/')) {
          const name = pathname.slice('/assets/styles/'.length)
          const filePath = resolve('resources/assets/styles', name)
          if (!name.includes('..') && existsSync(filePath))
            return new Response(readFileSync(filePath, 'utf8'), { headers: { 'content-type': 'text/css; charset=utf-8' } })
        }

        const publicPath = resolve('public', pathname.replace(/^\/+/, ''))
        if (!pathname.includes('..') && existsSync(publicPath) && pathname !== '/') {
          const ext = pathname.split('.').pop() ?? ''
          const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'css' ? 'text/css' : ext === 'woff2' ? 'font/woff2' : 'application/octet-stream'
          return new Response(Bun.file(publicPath), { headers: { 'content-type': mime } })
        }

        return new Response('', { status: 204 })
      },
    })
    baseUrl = `http://127.0.0.1:${server.port}`

    chrome = await launch({ shared: false, viewport: { width: 1440, height: 900 } })
    await chrome.cdp.send('DOM.enable')
    await chrome.cdp.send('CSS.enable')
  }, 120_000)

  afterAll(async () => {
    await chrome?.close().catch(() => {})
    await closeSharedBrowsers().catch(() => {})
    server?.stop(true)
  })

  it('verifies 150ms ease-in-out transitions and computed hover/active deltas on homepage in light and dark modes', async () => {
    const cdp = chrome!.cdp
    await navigate(cdp, `${baseUrl}/`, { timeoutMs: 15_000 })

    for (const mode of ['light', 'dark'] as const) {
      await setColorScheme(cdp, mode)

      // Primary Rex CTA pill
      const primaryRest = await snapshotElement(cdp, '.rex-pill--primary')
      const primaryHover = await snapshotElement(cdp, '.rex-pill--primary', ['hover'])
      const primaryActive = await snapshotElement(cdp, '.rex-pill--primary', ['active'])
      expect(primaryRest.transitionDuration, `${mode} primary duration`).toContain('0.15s')
      expect(primaryRest.transitionTimingFunction, `${mode} primary easing`).toContain('ease-in-out')
      expect(primaryHover.transform, `${mode} primary hover lift`).not.toBe(primaryRest.transform)
      expect(primaryHover.filter, `${mode} primary hover brightness`).toContain('brightness')
      expect(primaryHover.boxShadow, `${mode} primary hover glow`).not.toBe(primaryRest.boxShadow)
      expect(primaryActive.transform, `${mode} primary active press`).not.toBe(primaryHover.transform)

      // Ghost Rex CTA pill
      const ghostRest = await snapshotElement(cdp, '.rex-pill--ghost')
      const ghostHover = await snapshotElement(cdp, '.rex-pill--ghost', ['hover'])
      expect(ghostRest.transitionDuration, `${mode} ghost duration`).toContain('0.15s')
      expect(ghostRest.transitionTimingFunction, `${mode} ghost easing`).toContain('ease-in-out')
      expect(ghostHover.backgroundColor, `${mode} ghost hover fill`).not.toBe(ghostRest.backgroundColor)
      expect(ghostHover.borderColor, `${mode} ghost hover border`).not.toBe(ghostRest.borderColor)
      expect(ghostHover.transform, `${mode} ghost hover lift`).not.toBe(ghostRest.transform)

      // Footer link smooth color + underline transition
      const footerRest = await snapshotElement(cdp, '.site-footer-link')
      const footerHover = await snapshotElement(cdp, '.site-footer-link', ['hover'])
      expect(footerRest.transitionDuration, `${mode} footer link duration`).toContain('0.15s')
      expect(footerRest.transitionTimingFunction, `${mode} footer link easing`).toMatch(/ease-in-out|cubic-bezier\(0\.4, 0, 0\.2, 1\)/)
      expect(footerHover.color, `${mode} footer link hover color`).not.toBe(footerRest.color)
      expect(footerHover.textDecorationColor, `${mode} footer link hover underline`).not.toBe(footerRest.textDecorationColor)
    }

    // Reduced-motion disables transitions cleanly
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    const reducedPrimary = await snapshotElement(cdp, '.rex-pill--primary')
    const reducedFooter = await snapshotElement(cdp, '.site-footer-link')
    expect(reducedPrimary.transitionDuration).toBe('0s')
    expect(reducedFooter.transitionDuration).toBe('0s')
  }, 60_000)

  it('verifies ts-css 150ms hover transitions and CTA deltas on /pricing and /features in light and dark modes', async () => {
    const cdp = chrome!.cdp

    await navigate(cdp, `${baseUrl}/pricing`, { timeoutMs: 15_000 })
    for (const mode of ['light', 'dark'] as const) {
      await setColorScheme(cdp, mode)

      const primaryCtaRest = await snapshotElement(cdp, 'a[data-pricing-cta][data-cta-interval="month"].bg-accent-solid')
      const primaryCtaHover = await snapshotElement(cdp, 'a[data-pricing-cta][data-cta-interval="month"].bg-accent-solid', ['hover'])
      expect(primaryCtaRest.transitionDuration, `${mode} pricing primary CTA duration`).toBe('0.15s')
      expect(primaryCtaRest.transitionTimingFunction, `${mode} pricing primary CTA easing`).toMatch(/ease-in-out|cubic-bezier\(0\.4, 0, 0\.2, 1\)/)
      expect(primaryCtaHover.transform, `${mode} pricing primary CTA lift`).not.toBe(primaryCtaRest.transform)
      expect(primaryCtaHover.filter, `${mode} pricing primary CTA brightness`).toContain('brightness')
      expect(primaryCtaHover.boxShadow, `${mode} pricing primary CTA shadow`).not.toBe(primaryCtaRest.boxShadow)

      const secondaryCtaRest = await snapshotElement(cdp, 'a[data-pricing-cta][data-cta-interval="month"].bg-surface-raised')
      const secondaryCtaHover = await snapshotElement(cdp, 'a[data-pricing-cta][data-cta-interval="month"].bg-surface-raised', ['hover'])
      expect(secondaryCtaRest.transitionDuration, `${mode} pricing secondary CTA duration`).toBe('0.15s')
      expect(secondaryCtaHover.backgroundColor, `${mode} pricing secondary CTA bg`).not.toBe(secondaryCtaRest.backgroundColor)
      expect(secondaryCtaHover.transform, `${mode} pricing secondary CTA lift`).not.toBe(secondaryCtaRest.transform)

      const linkRest = await snapshotElement(cdp, 'main a.text-link')
      const linkHover = await snapshotElement(cdp, 'main a.text-link', ['hover'])
      expect(linkRest.transitionDuration, `${mode} pricing inline link duration`).toBe('0.15s')
      expect(linkHover.textDecorationColor, `${mode} pricing inline link underline`).not.toBe(linkRest.textDecorationColor)
    }

    await navigate(cdp, `${baseUrl}/features`, { timeoutMs: 15_000 })
    for (const mode of ['light', 'dark'] as const) {
      await setColorScheme(cdp, mode)

      const cardRest = await snapshotElement(cdp, 'a.features-card')
      const cardHover = await snapshotElement(cdp, 'a.features-card', ['hover'])
      expect(cardRest.transitionDuration, `${mode} feature card duration`).toContain('0.15s')
      expect(cardHover.transform, `${mode} feature card hover lift`).not.toBe(cardRest.transform)
      expect(cardHover.borderColor, `${mode} feature card hover border`).not.toBe(cardRest.borderColor)
    }
  }, 60_000)
})
