/**
 * This checkout's own server and a development account, for the scripts that
 * sign in to a real build of a native app (#227): `companion-sign-in.ts` on an
 * iOS Simulator and `studio-sign-in.ts` on a Mac.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { makeSampleRelease } from '../tests/fixtures/release'

export interface LocalServer {
  createAccount: () => Promise<{ email: string, password: string }>
  /** How many map tiles the app has fetched with the key it was given; undefined where none are served. */
  tilesFetched: () => number | undefined
  stop: () => void
}

/** The address the app was built for. Only this machine: the scripts create an account and type its password. */
export function localBase(): URL {
  const base = new URL(process.env.APP_URL || 'http://localhost:3977')
  if (base.hostname !== 'localhost')
    throw new Error(`APP_URL must be a localhost address, not ${base.origin}`)
  return base
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 90; attempt++) {
    const answer = await fetch(url).catch(() => undefined)
    if (answer?.ok)
      return
    await Bun.sleep(1000)
  }
  throw new Error(`${url} did not answer within 90 seconds`)
}

/** The search index the server answers from: two German streets, made for this run. A developer's own release stays as it is. */
async function sampleSearch(output: string, env: Record<string, string | undefined>): Promise<Record<string, string>> {
  const release = 'app-check'
  const dir = join(output, 'search', release)
  const pointer = { MAPS_RELEASE_POINTER: join(output, 'search', 'current.json') }
  await makeSampleRelease(dir, release)
  const child = Bun.spawn(['./buddy', 'maps:load', '--release', release, '--dir', dir], { env: { ...env, ...pointer }, stdout: 'pipe', stderr: 'pipe' })
  const said = (await Promise.all([child.stdout, child.stderr].map(stream => new Response(stream).text()))).join('')
  if (await child.exited !== 0)
    throw new Error(`buddy maps:load could not load the sample release: ${said}`)
  return pointer
}

/** The key the server gives out for its map. The stand-in below takes no other, and nothing else takes this one. */
const MAP_KEY = 'mapshq_pk_local_map'

/**
 * Stands in for tiles.mapshq.org, so a check needs no real key and spends no
 * quota: the same few streets of Oakland on every tile of the zooms that have
 * streets, and water with main roads further out. What a picture shows is that
 * the app draws our tiles in our style, not where it is. Native maps load tiles
 * over HTTPS alone, so it needs a certificate for localhost that this Mac
 * trusts (LOCAL_TILE_CERT and LOCAL_TILE_KEY, made in desktop.yml).
 */
function serveTiles(port: number, tls: { cert: Bun.BunFile, key: Bun.BunFile }): { url: string, fetched: () => number, stop: () => void } {
  let count = 0
  const tile = (name: string) => Bun.file(new URL(`../tests/fixtures/tiles/${name}.pbf.gz`, import.meta.url))
  const server = Bun.serve({
    port,
    tls,
    async fetch(request) {
      if (request.headers.get('X-MapsHQ-Key') !== MAP_KEY)
        return new Response(null, { status: 401 })
      const { origin, pathname } = new URL(request.url)
      if (pathname === '/tiles.json')
        return Response.json({ tilejson: '3.0.0', name: 'MapsHQ', tiles: [`${origin}/planet/local/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 14, attribution: '© OpenMapTiles © OpenStreetMap contributors' })
      const zoom = /^\/planet\/local\/(\d+)\/\d+\/\d+\.pbf$/.exec(pathname)?.[1]
      if (!zoom)
        return new Response(null, { status: 404 })
      count++
      return new Response(await tile(Number(zoom) >= 13 ? 'oakland-14-2627-6331' : 'oakland-11-328-791').bytes(), { headers: { 'Content-Type': 'application/vnd.mapbox-vector-tile', 'Content-Encoding': 'gzip' } })
    },
  })
  return { url: `https://localhost:${port}`, fetched: () => count, stop: () => void server.stop(true) }
}

/** Starts the API and the site, logging to `output`, and waits until they answer. */
export async function startLocalServer(base: URL, output: string): Promise<LocalServer> {
  mkdirSync(output, { recursive: true })
  const apiPort = String(Number(base.port) + 1)
  const { LOCAL_TILE_CERT: cert, LOCAL_TILE_KEY: certKey } = process.env
  const tiles = cert && certKey ? serveTiles(Number(base.port) + 2, { cert: Bun.file(cert), key: Bun.file(certKey) }) : undefined
  const own = { ...process.env, APP_ENV: 'development', PORT: base.port, PORT_API: apiPort, ...(tiles ? { MAPS_TILES_URL: tiles.url, MAPS_DEMO_KEY: MAP_KEY } : {}) }
  const env = { ...own, ...await sampleSearch(output, own) }

  // Each server has its own process group, so stopping it stops what it started.
  const children = [
    { args: ['./buddy', 'dev', '--api', '--port', apiPort], log: 'api.log' },
    { args: ['./buddy', 'serve', '--port', base.port], log: 'web.log' },
  ].map(({ args, log }) => {
    const file = Bun.file(join(output, log))
    return Bun.spawn(args, { env, stdout: file, stderr: file, detached: true })
  })
  const stop = (): void => {
    tiles?.stop()
    for (const child of children) {
      try {
        process.kill(-child.pid, 'SIGTERM')
      }
      catch {
        // It has already stopped.
      }
    }
  }

  try {
    await ready(new URL('/api/csrf-token', base).href)
  }
  catch (error) {
    stop()
    throw error
  }

  return {
    stop,
    tilesFetched: () => tiles?.fetched(),
    // The command logs the password to stderr, so neither stream is shown.
    async createAccount() {
      const child = Bun.spawn(['./buddy', 'maps:dev-account'], { env, stdout: 'ignore', stderr: 'pipe' })
      const text = await new Response(child.stderr).text()
      const [, email, password] = /Created (\S+)\. Its password[^\n]*\n\s*(\S+)/.exec(text) ?? []
      if (await child.exited !== 0 || !email || !password)
        throw new Error('buddy maps:dev-account did not create a new account; start from an empty database')
      if (process.env.GITHUB_ACTIONS)
        process.stdout.write(`::add-mask::${password}\n`)
      return { email, password }
    },
  }
}
