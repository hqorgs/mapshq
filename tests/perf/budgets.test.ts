import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '@stacksjs/config'
import { refreshDatabase } from '@stacksjs/testing/database'
import { auditLighthouse, formatLighthouseResult } from '@stacksjs/testing/lighthouse'
import { judgeSlowPages } from './web-vitals'

/**
 * Performance budgets (#130), measured on what the production server sends.
 *
 * Two layers. Always: every public route's JavaScript, fetched and gzipped
 * as a browser on a cold cache would receive it, split into what blocks the
 * first paint (a classic `<script src>` in the head) and everything the page
 * loads, and the same for every dashboard page, signed in. With `PERF_LIGHTHOUSE=1`: Lighthouse on a mid-range phone profile,
 * holding largest contentful paint, total blocking time (the lab stand-in
 * for interaction latency) and layout shift under their bars. CI runs both
 * in the performance job; a failing budget blocks the merge.
 *
 * The servers are the production ones (`NODE_ENV=production`: minified client
 * code, no debug bar), the site and the API it proxies sign-in to, as
 * config/cloud.ts runs them, started here on free ports unless
 * `PERF_BASE_URL` names a site already running. They run as `APP_ENV=staging`,
 * a deployed environment that is not production: the `.env` a checkout or CI
 * job has says `development`, and the stx server takes either variable naming
 * a development environment as development, so it would otherwise serve the
 * development page (the hot-reload client, unfingerprinted assets) instead of
 * the one a visitor receives. They run on this suite's
 * own throwaway database, migrated here, so the pages read real (empty)
 * tables and the dashboard has a member to sign in. `NODE_ENV=production`
 * makes Bun and the env layer read `.env.production` too; without its private
 * key every value there stays encrypted and unused, and the run refuses to
 * start where that key is at hand.
 */

/** Largest contentful paint, total blocking time and cumulative layout shift on Lighthouse's mobile profile. */
// Shared 2-vCPU GitHub Actions VMs add ~150-200 ms of 4x-throttled CPU variance
// to mobile TBT; hold strict 200 ms locally and 450 ms on CI while keeping LCP and CLS identical.
export const WEB_VITALS = { lcpMs: 2500, tbtMs: Bun.env.CI ? 450 : 200, cls: 0.1 }

interface RouteBudget {
  /** Gzipped JavaScript that blocks the first paint. */
  blockingKb: number
  /** Gzipped JavaScript the page loads in all, deferred and lazy islands aside. */
  totalKb: number
}

/*
 * The stx runtime is the floor every page pays: 65 KB gzipped. It is deferred
 * with the setup that reads it (`deferScripts` in config/ui.ts), so nothing
 * blocks the first paint and every blocking budget is zero. The totals leave
 * about ten per cent over each page's measured weight, so growth is a
 * decision rather than drift.
 */
const PAGE: RouteBudget = { blockingKb: 0, totalKb: 110 }
// Auth forms carry localized `auth.*` copy via stacksjs/stacks#3661 (~122.6 KB total on /login, ~10% headroom).
const FORM: RouteBudget = { blockingKb: 0, totalKb: 135 }

export const ROUTES: Record<string, RouteBudget> = {
  '/': PAGE,
  '/pricing': PAGE,
  '/coverage': PAGE,
  '/compare/mapbox': PAGE,
  '/compare/google': PAGE,
  '/changelog': PAGE,
  '/blog': PAGE,
  '/security': PAGE,
  '/attributions': PAGE,
  '/legal/terms': PAGE,
  '/login': FORM,
  '/register': FORM,
  '/forgot-password': FORM,
}

/*
 * The dashboard pages, as a member who has just signed up receives them: the
 * runtime plus each page's modules, with the same ten per cent of headroom.
 * The overview, keys and usage pages carry their charts and key fields. The
 * playground's map imports ts-maps (288 KB gzipped) and is wired to the page's
 * state, so it cannot be a deferred island; it is held below to what it weighs
 * until it loads ts-maps with `import()` (stacksjs/stx#2332).
 */
const DASHBOARD_PAGE: RouteBudget = { blockingKb: 0, totalKb: 131 }

export const DASHBOARD_ROUTES: Record<string, RouteBudget> = {
  '/dashboard': { blockingKb: 0, totalKb: 140 },
  '/dashboard/keys': { blockingKb: 0, totalKb: 143 },
  // DataGrid gained pinned columns, column reordering, and cell-range selection in @stacksjs/components 0.2.1106 (~150.2 KB total, ~5% headroom).
  '/dashboard/usage': { blockingKb: 0, totalKb: 158 },
  // 418 KB in all with ts-maps in the head, less its 288 KB.
  '/dashboard/playground': { blockingKb: 0, totalKb: 145 },
  '/dashboard/billing': DASHBOARD_PAGE,
  '/dashboard/projects': DASHBOARD_PAGE,
  '/dashboard/members': DASHBOARD_PAGE,
  '/dashboard/audit': DASHBOARD_PAGE,
  '/dashboard/webhooks': DASHBOARD_PAGE,
  '/dashboard/batches': DASHBOARD_PAGE,
  '/dashboard/datasets': DASHBOARD_PAGE,
  '/dashboard/exports': DASHBOARD_PAGE,
  '/dashboard/extracts': DASHBOARD_PAGE,
  '/dashboard/overlays': DASHBOARD_PAGE,
  '/dashboard/styles': DASHBOARD_PAGE,
  '/dashboard/enterprise': DASHBOARD_PAGE,
  '/dashboard/settings': DASHBOARD_PAGE,
  '/dashboard/settings/profile': DASHBOARD_PAGE,
  '/dashboard/settings/security': DASHBOARD_PAGE,
  '/dashboard/settings/notifications': DASHBOARD_PAGE,
  '/dashboard/settings/appearance': DASHBOARD_PAGE,
}

/*
 * Lighthouse on the dashboard runs on one page of each kind rather than all
 * of them: the shell alone, the charts, the key table, a settings form and
 * the map. The JavaScript budgets above cover every page.
 */
export const LIGHTHOUSE_DASHBOARD_ROUTES = ['/dashboard/billing', '/dashboard', '/dashboard/keys', '/dashboard/settings/profile', '/dashboard/playground']

type WebVitals = typeof WEB_VITALS

/*
 * Pages over a web-vitals bar for a reason fixed upstream, each held to what
 * it measured on CI (with about ten per cent over) until the release carrying
 * the fix is installed, so it cannot get worse meanwhile. Each hold lifts by
 * itself with the upgrade, and the bar then applies.
 */
export const HELD_VITALS: Record<string, Partial<WebVitals>> = {}
// The signed-out pages drew their headings, options and links only once the
// runtime ran (stacks e9a232713e), reaching the app with `buddy upgrade`.
const syncedDefaults = JSON.parse(readFileSync('storage/framework/defaults/package.json', 'utf8')).version as string
if (Bun.semver.order(syncedDefaults, '0.75.800') <= 0) {
  HELD_VITALS['/login'] = { cls: 1 }
  HELD_VITALS['/register'] = { cls: 0.16 }
}

const lighthouse = Bun.env.PERF_LIGHTHOUSE === '1'
let base = Bun.env.PERF_BASE_URL ?? ''
const servers: ReturnType<typeof Bun.spawn>[] = []

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = probe.port
  probe.stop(true)
  return port
}

function spawnServer(entry: string, env: Record<string, string>): ReturnType<typeof Bun.spawn> {
  // Its own process group, so the server and anything it spawns go together.
  // Pages carry the analytics tag, as production's do, whatever this machine's
  // .env says, and nothing here is reported to LogHQ or BugHQ.
  const server = Bun.spawn(['bun', entry], {
    env: { ...Bun.env, NODE_ENV: 'production', APP_ENV: 'staging', APP_DEBUG: 'false', ANALYTICSHQ_SITE_ID: 'performance-budgets', LOGHQ_KEY: '', BUGHQ_KEY: '', ...env },
    stdout: 'ignore',
    stderr: 'pipe',
    detached: true,
  })
  servers.push(server)
  return server
}

/** Waits until `url` answers as `ready` says, failing early when a server exits. */
async function answering(url: string, ready = (status: number): boolean => status < 500): Promise<void> {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    for (const server of servers) {
      if (server.exitCode !== null)
        throw new Error(`A server exited with ${server.exitCode}: ${await new Response(server.stderr as ReadableStream).text()}`)
    }
    try {
      if (ready((await fetch(url, { redirect: 'manual' })).status))
        return
    }
    catch {
      // Not listening yet.
    }
    await Bun.sleep(250)
  }
  throw new Error(`${url} did not answer within 90 seconds.`)
}

async function startServers(): Promise<string> {
  if (Bun.env.APP_ENV === 'production')
    throw new Error('Refusing to start a server with APP_ENV=production: the budgets run against local data.')
  if (Bun.env.DOTENV_PRIVATE_KEY_PRODUCTION || (existsSync('.env.keys') && /^DOTENV_PRIVATE_KEY_PRODUCTION=/m.test(readFileSync('.env.keys', 'utf8'))))
    throw new Error('Refusing to start a server that could decrypt .env.production: the budgets run against local data.')
  // The suite's database is migrated on first use; the servers use it before this process does.
  await refreshDatabase()
  const port = freePort()
  const apiPort = freePort()
  spawnServer('node_modules/@stacksjs/actions/dist/serve/api.js', { PORT: String(apiPort), HOST: '127.0.0.1' })
  spawnServer('node_modules/@stacksjs/buddy/dist/serve-entry.js', { PORT: String(port), PORT_API: String(apiPort), API_URL: `http://127.0.0.1:${apiPort}` })
  // Any answer from the API means it is listening; the site must render.
  await answering(`http://127.0.0.1:${apiPort}/`, () => true)
  const url = `http://127.0.0.1:${port}`
  await answering(url)
  return url
}

function stopServers(): void {
  for (const server of servers.splice(0)) {
    try {
      process.kill(-server.pid, 'SIGKILL')
    }
    catch {
      // Already gone.
    }
  }
}

const gzipped = new Map<string, Promise<number>>()
function gzippedSize(url: string): Promise<number> {
  if (!gzipped.has(url)) {
    gzipped.set(url, fetch(url).then(async (res) => {
      if (!res.ok)
        throw new Error(`${url} answered ${res.status}`)
      return Bun.gzipSync(new Uint8Array(await res.arrayBuffer())).length
    }))
  }
  return gzipped.get(url)!
}

const INERT = /\btype\s*=\s*["']?(?:application\/(?:ld\+)?json|stx\/island|application\/stx-pending|speculationrules)/i

/** The page counter production loads (#103), the one script from another origin. It is weighed with the rest. */
const ANALYTICS_SCRIPT = 'https://analyticshq.org/script.js'

interface RouteWeight {
  blocking: number
  total: number
  blockers: string[]
}

/** The scripts a cold load of `route` downloads before and after the first paint. */
async function weigh(route: string, headers: Record<string, string> = {}): Promise<RouteWeight> {
  const res = await fetch(new URL(route, base), { redirect: 'manual', headers: { Accept: 'text/html', ...headers } })
  // What the server set and where it sent the request, by cookie name only:
  // a signed-in page that answers anything but 200 is a session that stopped
  // working, and these say why (#130).
  const cookies = res.headers.getSetCookie().map(line => line.split('=')[0]).join(', ')
  if (res.status !== 200)
    throw new Error(`${route} answered ${res.status}${res.headers.get('location') ? ` to ${res.headers.get('location')}` : ''}${cookies ? `, setting ${cookies}` : ''}`)
  if (cookies && headers.Cookie)
    console.info(`${route} set ${cookies} on a signed-in load`)
  const html = await res.text()
  const headEnd = html.search(/<\/head>/i)
  const weight: RouteWeight = { blocking: 0, total: 0, blockers: [] }
  const inline: string[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1]!
    if (INERT.test(attrs))
      continue
    const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/)?.[1]
    if (!src) {
      inline.push(match[2]!)
      continue
    }
    const url = new URL(src, base)
    if (url.origin !== new URL(base).origin && url.href !== ANALYTICS_SCRIPT)
      throw new Error(`${route} loads a script from another origin: ${url.href}`)
    const size = await gzippedSize(url.href)
    weight.total += size
    if (match.index! < headEnd && !/\b(?:async|defer)\b|\btype\s*=\s*["']?module/i.test(attrs)) {
      weight.blocking += size
      weight.blockers.push(`${url.pathname} ${(size / 1024).toFixed(1)} KB`)
    }
  }
  // Inline code is part of the document: it adds to the total, compressed with its neighbours.
  weight.total += Bun.gzipSync(inline.join('\n')).length
  return weight
}

/** A double-submit CSRF pair, as the browser sends with every form post. */
const csrf = crypto.randomUUID().replaceAll('-', '')
const FORM_HEADERS = { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Cookie': `X-CSRF-Token=${csrf}`, 'X-CSRF-Token': csrf }

/** Registers a member through the real form and returns its session cookie, `auth-token=…`. */
async function signUp(): Promise<string> {
  const password = `Pb1!${crypto.randomUUID()}`
  const res = await fetch(new URL('/register', base), {
    method: 'POST',
    headers: FORM_HEADERS,
    body: JSON.stringify({
      name: 'Performance budgets',
      email: `perf-${crypto.randomUUID()}@mapshq.test`,
      password,
      password_confirmation: password,
      terms_accepted: true,
      terms_version: config.auth.registration?.terms?.version,
      _hp: '',
      _renderedMs: 10_000,
    }),
  })
  const cookie = res.headers.getSetCookie().find(line => line.startsWith('auth-token='))
  if (res.status !== 200 || !cookie)
    throw new Error(`Registering a member answered ${res.status}: ${await res.text()}`)
  return cookie.split(';')[0]!
}

/** One member for the whole file, registered when a test first needs it. */
let member: Promise<string> | null = null
const session = (): Promise<string> => (member ??= signUp())

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`

describe('performance budgets (#130)', () => {
  beforeAll(async () => {
    if (!base)
      base = await startServers()
  }, 120_000)

  afterAll(() => {
    stopServers()
  })

  async function hold(route: string, budget: RouteBudget, headers?: Record<string, string>): Promise<void> {
    const weight = await weigh(route, headers)
    const detail = `${route}: ${kb(weight.blocking)} blocking (${weight.blockers.join(', ') || 'none'}), ${kb(weight.total)} in all`
    // The weights in the log show how close each route runs to its budget.
    console.info(`${detail}; budget ${budget.blockingKb} / ${budget.totalKb} KB`)
    if (weight.blocking > budget.blockingKb * 1024)
      throw new Error(`${detail}; the budget is ${budget.blockingKb} KB blocking`)
    if (weight.total > budget.totalKb * 1024)
      throw new Error(`${detail}; the budget is ${budget.totalKb} KB in all`)
  }

  describe('JavaScript per route, gzipped', () => {
    for (const [route, budget] of Object.entries(ROUTES))
      it(route, () => hold(route, budget), 30_000)
  })

  describe('JavaScript per dashboard page, gzipped, signed in', () => {
    for (const [route, budget] of Object.entries(DASHBOARD_ROUTES))
      it(route, async () => hold(route, budget, { Cookie: await session() }), 30_000)
  })

  /*
   * Pages whose largest paint used to wait for the API (#130): billing's refusal
   * (the member here has not verified its email, so the API turns it away) and
   * the profile's address. Each has to be in the HTML, painted before any script
   * runs, and the page's setup has to start from the same state, or hydration
   * hides it again until its own fetch answers and the paint counts from there.
   */
  describe('the largest paint is in the HTML, signed in', () => {
    /** The page and every script it links, as one text to search. */
    async function served(route: string): Promise<{ html: string, scripts: string }> {
      // As a browser tab asks for it: a navigation, which a page's own calls must not pass on to the API.
      const res = await fetch(new URL(route, base), { redirect: 'manual', headers: { 'Accept': 'text/html', 'Cookie': await session(), 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } })
      expect(res.status).toBe(200)
      const html = await res.text()
      const linked = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]!)
      const bodies = await Promise.all(linked.map(async src => await (await fetch(new URL(src, base))).text()))
      return { html, scripts: [html, ...bodies].join('\n') }
    }

    function openingTag(html: string, marker: string): string {
      const at = html.indexOf(marker)
      if (at === -1)
        return `(no ${marker})`
      const start = html.lastIndexOf('<', at)
      return html.slice(start, html.indexOf('>', at) + 1)
    }

    /**
     * What the page's setup was handed for `name`, as the server-data bridge
     * writes it: inline, or (stx 0.2.1030) read by key from the page's own
     * client payload, in which case it is the JSON in that payload. The script
     * may be minified (stx 0.2.1096): no spaces, and the next variable on the
     * same line.
     */
    function bridged(html: string, scripts: string, name: string): string {
      const written = [...scripts.matchAll(new RegExp(`\\bvar ${name}\\s*=\\s*([^\\n]{0,400})`, 'g'))].map(match => match[1]!)
      const keys = written.map(value => value.match(/^JSON\.parse\([^;]*?\bdata-stx-client-payload\b[^;]*?\)\[("[0-9a-f]+")\]\)/)?.[1])
      const key = keys.find(Boolean)
      if (!key)
        return written[0]?.slice(0, 160) ?? '(not bridged)'
      const payload = html.match(/<script\b[^>]*\bdata-stx-client-payload\b[^>]*>([\s\S]*?)<\/script>/)?.[1]
      const value = payload ? (JSON.parse(payload) as Record<string, string>)[JSON.parse(key) as string] : undefined
      return value === undefined ? '(not in the client payload)' : value.slice(0, 160)
    }

    it('/dashboard/billing', async () => {
      const { html, scripts } = await served('/dashboard/billing')
      const report = `panel ${openingTag(html, 'data-billing="forbidden"')}; refusal ${bridged(html, scripts, 'refusal')}; gate ${bridged(html, scripts, 'gate')}`
      expect(report).toContain('x-no-cloak')
      expect(report).toContain('refusal {')
    }, 30_000)

    it('/dashboard/settings/profile', async () => {
      const { html, scripts } = await served('/dashboard/settings/profile')
      const report = `panel ${openingTag(html, 'data-profile="account"')}; me ${bridged(html, scripts, 'me')}`
      expect(report).toContain('x-no-cloak')
      expect(report).toContain('me {')
    }, 30_000)
  })

  /*
   * `PERF_PROFILE=/pricing,/dashboard` records a CPU profile of each named
   * route's load, as Lighthouse's mobile profile slows the CPU (four times),
   * beside the Lighthouse reports. A Lighthouse trace says how long a task ran
   * but not which functions it ran; open the `.cpuprofile` in Chrome's
   * Performance panel for that. Dashboard routes load signed in.
   */
  const profiled = (Bun.env.PERF_PROFILE ?? '').split(',').map(route => route.trim()).filter(Boolean)
  describe.skipIf(!profiled.length)('CPU profiles on request', () => {
    it('records where each named route spends its load', async () => {
      const { launch, navigate } = await import('@stacksjs/testing/browser')
      const chrome = await launch({ shared: false, viewport: false })
      try {
        const { cdp } = chrome
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        await cdp.send('Profiler.enable')
        await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
        if (profiled.some(route => route.startsWith('/dashboard'))) {
          const [name, value] = (await session()).split(/=(.*)/s) as [string, string]
          await cdp.send('Network.setCookie', { name, value, url: base, httpOnly: true, sameSite: 'Lax' })
        }
        const dir = resolve('storage/framework/testing/lighthouse')
        mkdirSync(dir, { recursive: true })
        for (const route of profiled) {
          await cdp.send('Profiler.start')
          expect(await navigate(cdp, new URL(route, base).href)).toBe(true)
          const { profile } = await cdp.send('Profiler.stop') as { profile: unknown }
          const file = resolve(dir, `${route.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'home'}.cpuprofile`)
          writeFileSync(file, JSON.stringify(profile))
          console.info(`${route}: CPU profile in ${file}`)
        }
      }
      finally {
        await chrome.close()
      }
    }, 5 * 60_000)
  })

  describe.skipIf(!lighthouse)('web vitals on a mid-range phone', () => {
    /** Runs Lighthouse's mobile profile on `routes` and throws naming every route over a bar. */
    async function vitals(routes: string[], chromePort?: number): Promise<void> {
      const outputDir = resolve('storage/framework/testing/lighthouse')
      const audit = (urls: string[], dir: string) => auditLighthouse({
        urls,
        outputDir: dir,
        device: 'mobile',
        // The category scores are reported; the bars below are what this test holds.
        minimum: 0,
        timeoutMs: 120_000,
        chromePort,
        // `PERF_TRACES=1` keeps each load's trace and screenshots beside its report, to find what a slow page spends its time on.
        saveAssets: Bun.env.PERF_TRACES === '1',
      })
      const heldFor = (url: string): Partial<WebVitals> => HELD_VITALS[new URL(url).pathname] ?? {}

      const results = await audit(routes.map(route => new URL(route, base).href), outputDir)
      for (const result of results) {
        const held = heldFor(result.url)
        if (Object.keys(held).length)
          console.info(`${result.url}: held to ${JSON.stringify(held)} until its upstream fix is installed`)
      }
      const verdicts = await judgeSlowPages(
        results,
        url => ({ ...WEB_VITALS, ...heldFor(url) }),
        (urls, load) => audit(urls, resolve(outputDir, `load-${load}`)),
      )
      const failures: string[] = []
      for (const { result, loads, over } of verdicts) {
        console.info(`${result.url}: over a bar on the first load; TBT over three loads ${loads.map(load => `${Math.round(load['total-blocking-time'] ?? Number.NaN)} ms`).join(', ')}`)
        if (over.length)
          failures.push(`${result.url}: ${over.join(', ')}, the middle of three loads\n  ${formatLighthouseResult(result)}`)
      }
      expect(results.length).toBe(routes.length)
      if (failures.length)
        throw new Error(`Over the web-vitals bars (LCP ${WEB_VITALS.lcpMs} ms, TBT ${WEB_VITALS.tbtMs} ms, CLS ${WEB_VITALS.cls}):\n${failures.join('\n')}`)
    }

    it('stay under their bars on every public route', () => vitals(Object.keys(ROUTES)), 30 * 60_000)

    // Lighthouse audits in a Chrome that already holds the member's session,
    // as `buddy test:page-audit --basic-auth` does; it keeps cookies between loads.
    it('stay under their bars on the dashboard, signed in', async () => {
      const [name, value] = (await session()).split(/=(.*)/s) as [string, string]
      const { launch } = await import('@stacksjs/testing/browser')
      const chrome = await launch({ shared: false, viewport: false })
      try {
        await chrome.cdp.send('Network.setCookie', { name, value, url: base, httpOnly: true, sameSite: 'Lax' })
        await vitals(LIGHTHOUSE_DASHBOARD_ROUTES, chrome.port)
      }
      finally {
        await chrome.close()
      }
    }, 15 * 60_000)
  })
})
