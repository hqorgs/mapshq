import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { auditLighthouse, formatLighthouseResult } from '@stacksjs/testing/lighthouse'

/**
 * Performance budgets (#130), measured on what the production server sends.
 *
 * Two layers. Always: every public route's JavaScript, fetched and gzipped
 * as a browser on a cold cache would receive it, split into what blocks the
 * first paint (a classic `<script src>` in the head) and everything the page
 * loads. With `PERF_LIGHTHOUSE=1`: Lighthouse on a mid-range phone profile,
 * holding largest contentful paint, total blocking time (the lab stand-in
 * for interaction latency) and layout shift under their bars. CI runs both
 * in the performance job; a failing budget blocks the merge.
 *
 * The server is the production one (`NODE_ENV=production`: minified client
 * code, no debug bar), started here on a free port unless `PERF_BASE_URL`
 * names one already running. It reads the same `.env` as the rest of the
 * suite, never `.env.production`.
 */

/** Largest contentful paint, total blocking time and cumulative layout shift on Lighthouse's mobile profile. */
export const WEB_VITALS = { lcpMs: 2500, tbtMs: 200, cls: 0.1 }

interface RouteBudget {
  /** Gzipped JavaScript that blocks the first paint. */
  blockingKb: number
  /** Gzipped JavaScript the page loads in all, deferred and lazy islands aside. */
  totalKb: number
}

/*
 * The stx runtime is the floor every page pays: 65 KB gzipped, loaded in the
 * head because the page's inline setup reads it. The budgets leave about ten
 * per cent over each page's measured weight, so growth is a decision rather
 * than drift.
 */
const PAGE: RouteBudget = { blockingKb: 72, totalKb: 110 }
const FORM: RouteBudget = { blockingKb: 77, totalKb: 117 }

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
 * The coverage map is a `client="visible"` island, so ts-maps (288 KB
 * gzipped) belongs with it rather than in front of the first paint. stx
 * 38194788653 does that; until a release carrying it is installed, the
 * coverage page still loads the map in the head and is held to that.
 */
function installed(name: string): string {
  return JSON.parse(readFileSync(resolve('node_modules', name, 'package.json'), 'utf8')).version
}
const islandModulesReleased = Bun.semver.order(installed('@stacksjs/stx'), '0.2.1020') > 0
if (!islandModulesReleased)
  ROUTES['/coverage'] = { blockingKb: 390, totalKb: 425 }

const lighthouse = Bun.env.PERF_LIGHTHOUSE === '1'
let base = Bun.env.PERF_BASE_URL ?? ''
let server: ReturnType<typeof Bun.spawn> | null = null

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = probe.port
  probe.stop(true)
  return port
}

async function startServer(): Promise<string> {
  if (Bun.env.APP_ENV === 'production')
    throw new Error('Refusing to start a server with APP_ENV=production: the budgets run against local data.')
  const port = freePort()
  // Its own process group, so the server and anything it spawns go together.
  server = Bun.spawn(['bun', 'node_modules/@stacksjs/buddy/dist/serve-entry.js'], {
    env: { ...Bun.env, NODE_ENV: 'production', APP_DEBUG: 'false', PORT: String(port), PORT_API: String(freePort()) },
    stdout: 'ignore',
    stderr: 'pipe',
    detached: true,
  })
  const url = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error(`The server exited with ${server.exitCode}: ${await new Response(server.stderr as ReadableStream).text()}`)
    try {
      if ((await fetch(url, { redirect: 'manual' })).status < 500)
        return url
    }
    catch {
      // Not listening yet.
    }
    await Bun.sleep(250)
  }
  throw new Error('The server did not answer within 90 seconds.')
}

function stopServer(): void {
  if (!server)
    return
  try {
    process.kill(-server.pid, 'SIGKILL')
  }
  catch {
    // Already gone.
  }
  server = null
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

interface RouteWeight {
  blocking: number
  total: number
  blockers: string[]
}

/** The scripts a cold load of `route` downloads before and after the first paint. */
async function weigh(route: string): Promise<RouteWeight> {
  const res = await fetch(new URL(route, base), { redirect: 'manual' })
  expect(res.status).toBe(200)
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
    if (url.origin !== new URL(base).origin)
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

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`

describe('performance budgets (#130)', () => {
  beforeAll(async () => {
    if (!base)
      base = await startServer()
  }, 120_000)

  afterAll(() => {
    stopServer()
  })

  describe('JavaScript per route, gzipped', () => {
    for (const [route, budget] of Object.entries(ROUTES)) {
      it(route, async () => {
        const weight = await weigh(route)
        const detail = `${route}: ${kb(weight.blocking)} blocking (${weight.blockers.join(', ') || 'none'}), ${kb(weight.total)} in all`
        // The weights in the log show how close each route runs to its budget.
        console.info(`${detail}; budget ${budget.blockingKb} / ${budget.totalKb} KB`)
        if (weight.blocking > budget.blockingKb * 1024)
          throw new Error(`${detail}; the budget is ${budget.blockingKb} KB blocking`)
        if (weight.total > budget.totalKb * 1024)
          throw new Error(`${detail}; the budget is ${budget.totalKb} KB in all`)
      }, 30_000)
    }
  })

  describe.skipIf(!lighthouse)('web vitals on a mid-range phone', () => {
    it('stay under their bars on every route', async () => {
      const results = await auditLighthouse({
        urls: Object.keys(ROUTES).map(route => new URL(route, base).href),
        outputDir: resolve('storage/framework/testing/lighthouse'),
        device: 'mobile',
        // The category scores are reported; the bars below are what this test holds.
        minimum: 0,
        timeoutMs: 120_000,
      })
      const failures: string[] = []
      for (const result of results) {
        const lcp = result.metrics['largest-contentful-paint']
        const tbt = result.metrics['total-blocking-time']
        const cls = result.metrics['cumulative-layout-shift']
        const over = [
          lcp === undefined || lcp > WEB_VITALS.lcpMs ? `LCP ${lcp === undefined ? 'missing' : `${Math.round(lcp)} ms`}` : '',
          tbt === undefined || tbt > WEB_VITALS.tbtMs ? `TBT ${tbt === undefined ? 'missing' : `${Math.round(tbt)} ms`}` : '',
          cls === undefined || cls > WEB_VITALS.cls ? `CLS ${cls === undefined ? 'missing' : cls.toFixed(3)}` : '',
        ].filter(Boolean)
        if (over.length)
          failures.push(`${result.url}: ${over.join(', ')}\n  ${formatLighthouseResult(result)}`)
      }
      expect(results.length).toBe(Object.keys(ROUTES).length)
      if (failures.length)
        throw new Error(`Over the web-vitals bars (LCP ${WEB_VITALS.lcpMs} ms, TBT ${WEB_VITALS.tbtMs} ms, CLS ${WEB_VITALS.cls}):\n${failures.join('\n')}`)
    }, 30 * 60_000)
  })
})
