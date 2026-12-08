import type { IpBuildReport } from '../../../app/Data/Ip/build'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { ipDownloads } from '../../../app/Data/Ip/datasets'
import { checkBuild, IpRefreshError, latestIp2locationRelease, refreshIpDatabase } from '../../../app/Data/Ip/refresh'
import { forgetIpLookup, ipLookup, readIpPointer } from '../../../app/Search/Lookup/IpLookup'
import { parseIp } from '../../../app/Support/ipAddress'
import { FIXTURE_CHECKS, ipSourceFiles } from '../../fixtures/ip'

const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex')
const NOW = new Date('2026-12-07T04:30:00Z')

/** IP2Location's public folder and DB-IP's downloads, serving the fixture files. */
function fakeServer(options: { date?: string, months?: string[], html?: string, badMd5?: string } = {}) {
  const files = ipSourceFiles(options.date ?? '2026-12-01')
  const months = options.months ?? ['2026-11', '2026-12']
  const calls: string[] = []
  const routes = new Map<string, () => Response>()
  for (const month of months) {
    for (const item of ipDownloads({ month })) {
      const bytes = files[`${item.key}.${item.format === 'zip' ? 'zip' : 'csv.gz'}`]!
      routes.set(item.url, () => item.key === options.html
        ? new Response('<html>Daily download limit reached</html>', { headers: { 'content-type': 'text/html' } })
        : new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }))
      if (item.md5Url)
        routes.set(item.md5Url, () => new Response(`${item.key === options.badMd5 ? '0'.repeat(32) : md5(bytes)}  ${item.url.split('/').pop()}\n`))
    }
  }
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    const route = routes.get(url)
    if (!route)
      return new Response('not found', { status: 404 })
    const response = route()
    return method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response
  }) as typeof fetch
  return { fetch: fetchImpl, calls, downloads: () => calls.filter(c => c.startsWith('GET') && !c.endsWith('.md5')) }
}

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mapshq-ip-refresh-'))
})
afterEach(() => {
  forgetIpLookup()
  rmSync(dir, { recursive: true, force: true })
})

const refresh = (server: ReturnType<typeof fakeServer>, extra: Partial<Parameters<typeof refreshIpDatabase>[0]> = {}) =>
  refreshIpDatabase({ dir, fetch: server.fetch, now: NOW, ...FIXTURE_CHECKS, ...extra })

describe('refreshing the IP database (#157)', () => {
  it('downloads, verifies, builds, checks and puts a database in service', async () => {
    const server = fakeServer()
    const result = await refresh(server)
    expect(result.status).toBe('built')
    if (result.status !== 'built')
      return
    expect(result.report.release).toBe('202612-20261201')
    expect(result.previous).toBeNull()
    expect(readIpPointer(dir)).toMatchObject({ file: 'ip-202612-20261201.sqlite', release: '202612-20261201' })
    expect(server.downloads()).toHaveLength(6)
    // Downloads are not kept once the database is built.
    expect(existsSync(join(dir, 'sources'))).toBe(false)
    const lookup = (await import('../../../app/Search/Lookup/IpLookup')).IpLookup.open(result.report.file)
    try {
      const db11 = lookup.info.sources.find(s => s.dataset === 'ip2location-lite-db11')!
      expect(db11.version).toBe('2026-12-01')
      expect(db11.checks).toEqual([expect.stringMatching(/^md5:[0-9a-f]{32}$/), 'crc32'])
      expect(lookup.info.sources.find(s => s.dataset === 'dbip-city-lite')).toMatchObject({ version: '2026-12', checks: ['gzip-crc32'] })
    }
    finally {
      lookup.close()
    }
  })

  it('asks before downloading, and skips when no source has changed', async () => {
    await refresh(fakeServer())
    const again = fakeServer()
    const result = await refresh(again)
    expect(result).toEqual({ status: 'skipped', release: '202612-20261201', reason: 'no source has changed since 202612-20261201' })
    expect(again.downloads()).toEqual([])
    expect(again.calls.every(c => c.startsWith('HEAD') || c.endsWith('.md5'))).toBe(true)
  })

  it('builds the next release when IP2Location publishes, keeping the previous database', async () => {
    await refresh(fakeServer())
    const result = await refresh(fakeServer({ date: '2026-12-15' }), { now: new Date('2026-12-16T04:30:00Z') })
    expect(result).toMatchObject({ status: 'built', previous: '202612-20261201', report: { release: '202612-20261215' } })
    expect(readdirSync(dir).filter(n => n.endsWith('.sqlite')).sort()).toEqual(['ip-202612-20261201.sqlite', 'ip-202612-20261215.sqlite'])
    // A third release prunes the oldest: the one in service and the one before it stay.
    await refresh(fakeServer({ date: '2027-01-01', months: ['2026-12', '2027-01'] }), { now: new Date('2027-01-02T04:30:00Z') })
    expect(readdirSync(dir).filter(n => n.endsWith('.sqlite')).sort()).toEqual(['ip-202612-20261215.sqlite', 'ip-202701-20270101.sqlite'])
  })

  it('reads last month\'s DB-IP file until this month\'s is published', async () => {
    const server = fakeServer({ months: ['2026-11'] })
    const result = await refresh(server)
    expect(result).toMatchObject({ status: 'built', report: { release: '202611-20261201' } })
    expect(server.calls).toContain('HEAD https://download.db-ip.com/free/dbip-city-lite-2026-12.csv.gz')
    expect(server.calls).toContain('GET https://download.db-ip.com/free/dbip-city-lite-2026-11.csv.gz')
  })

  it('keeps the database in service when a download fails its MD5', async () => {
    await refresh(fakeServer())
    const before = readFileSync(join(dir, 'current.json'), 'utf8')
    await expect(refresh(fakeServer({ date: '2026-12-15', badMd5: 'asn-v6' }), { now: new Date('2026-12-16T04:30:00Z') })).rejects.toThrow(/asn-v6: MD5 .* does not match the published 0{32}/)
    expect(readFileSync(join(dir, 'current.json'), 'utf8')).toBe(before)
    expect(existsSync(join(dir, 'sources'))).toBe(false)
    expect(readdirSync(dir).filter(n => n.endsWith('.sqlite'))).toEqual(['ip-202612-20261201.sqlite'])
  })

  it('refuses a web page in place of the file (a bad token, a quota)', async () => {
    await expect(refresh(fakeServer({ html: 'db11-v6' }))).rejects.toThrow(/db11-v6: the download answered a web page/)
    expect(readIpPointer(dir)).toBeNull()
  })

  it('keeps the database in service when the new one fails a canary', async () => {
    await refresh(fakeServer())
    await expect(refresh(fakeServer(), { force: true, canaries: [{ address: '8.8.8.8', country: 'FR' }] })).rejects.toThrow(IpRefreshError)
    expect(readIpPointer(dir)?.file).toBe('ip-202612-20261201.sqlite')
    expect(readdirSync(dir).filter(n => n.endsWith('.sqlite'))).toEqual(['ip-202612-20261201.sqlite'])
  })

  it('gives a forced rebuild of the release in service a file of its own', async () => {
    await refresh(fakeServer())
    const result = await refresh(fakeServer(), { force: true })
    expect(result.status).toBe('built')
    const pointer = readIpPointer(dir)!
    expect(pointer.file).toMatch(/^ip-202612-20261201-[a-z0-9]+\.sqlite$/)
    expect(existsSync(join(dir, 'ip-202612-20261201.sqlite'))).toBe(true)
  })

  it('builds offline from files already there, checking any MD5 kept beside them', async () => {
    mkdirSync(join(dir, 'sources'))
    for (const [name, bytes] of Object.entries(ipSourceFiles()))
      writeFileSync(join(dir, 'sources', name), bytes)
    writeFileSync(join(dir, 'sources', 'db11-v4.zip.md5'), `${'f'.repeat(32)}  IP2LOCATION-LITE-DB11.CSV.ZIP\n`)
    await expect(refreshIpDatabase({ dir, offline: true, now: NOW, ...FIXTURE_CHECKS })).rejects.toThrow(/db11-v4: MD5 .* does not match/)
    writeFileSync(join(dir, 'sources', 'db11-v4.zip.md5'), `${md5(ipSourceFiles()['db11-v4.zip']!)}  IP2LOCATION-LITE-DB11.CSV.ZIP\n`)
    expect(await refreshIpDatabase({ dir, offline: true, now: NOW, ...FIXTURE_CHECKS })).toMatchObject({ status: 'built' })
    // An offline build leaves the files it read where they were.
    expect(existsSync(join(dir, 'sources', 'db11-v4.zip'))).toBe(true)
  })

  it('records a token download without the token', async () => {
    const files = ipSourceFiles()
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      const match = /file=(\w+)/.exec(url)?.[1]
      const key = { DB11LITECSV: 'db11-v4.zip', DB11LITECSVIPV6: 'db11-v6.zip', DBASNLITE: 'asn-v4.zip', DBASNLITEIPV6: 'asn-v6.zip' }[match ?? ''] ?? (url.includes('dbip-city') ? 'dbip-city.csv.gz' : url.includes('dbip-asn') ? 'dbip-asn.csv.gz' : '')
      if (!key)
        return new Response('not found', { status: 404 })
      return init?.method === 'HEAD' ? new Response(null) : new Response(files[key])
    }) as typeof fetch
    const result = await refreshIpDatabase({ dir, fetch: fetchImpl, now: NOW, ip2locationToken: 'secret-token', ...FIXTURE_CHECKS })
    expect(result.status).toBe('built')
    const text = readFileSync(join(dir, readIpPointer(dir)!.file)).toString('latin1')
    expect(text).not.toContain('secret-token')
    expect(text).toContain('token=REDACTED')
  })
})

describe('checks before a database goes into service', () => {
  const report = (rows: number): IpBuildReport => ({
    file: '/nonexistent',
    release: 'r',
    bytes: 0,
    locations: 0,
    networks: 0,
    seconds: 0,
    stats: { location4: { rows, lead: 0, fill: 0 }, location6: { rows, lead: 0, fill: 0 }, network4: { rows, lead: 0, fill: 0 }, network6: { rows, lead: 0, fill: 0 } },
  })

  it('refuses too few rows, and a shrink past the limit', () => {
    expect(checkBuild(report(10), null, { minRows: { location4: 11 } })).toBe('location4 has 10 rows, fewer than the 11 expected')
    const previous = { location4: { rows: 100, lead: 0, fill: 0 } }
    expect(checkBuild(report(79), previous, { ...FIXTURE_CHECKS, maxShrink: 0.2 })).toBe('location4 shrank from 100 to 79 rows, more than 20%')
  })

  it('names IP2Location\'s release days', () => {
    expect(latestIp2locationRelease(new Date('2026-12-14T23:59:59Z'))).toBe('2026-12-01')
    expect(latestIp2locationRelease(new Date('2026-12-15T00:00:00Z'))).toBe('2026-12-15')
  })
})

describe('the IP database in service', () => {
  it('follows the pointer, and keeps the open database when a new one cannot be opened', async () => {
    const original = config.mapshq.ip.dir
    try {
      ;(config.mapshq.ip as { dir: string }).dir = dir
      expect(ipLookup(0)).toBeNull()
      await refresh(fakeServer())
      // The pointer is looked at again only after 30 s.
      expect(ipLookup(1_000)).toBeNull()
      const first = ipLookup(31_000)
      expect(first?.info.release).toBe('202612-20261201')
      expect(first?.lookup(parseIp('8.8.8.8')!).location?.city).toBe('Example Valley')

      writeFileSync(join(dir, 'broken.sqlite'), 'not a database')
      writeFileSync(join(dir, 'current.json'), JSON.stringify({ file: 'broken.sqlite', release: 'broken', activatedAt: '' }))
      expect(ipLookup(62_000)).toBe(first)
      expect(ipLookup(93_000)).toBe(first)

      await refresh(fakeServer({ date: '2026-12-15' }), { now: new Date('2026-12-16T04:30:00Z') })
      const second = ipLookup(124_000)
      expect(second?.info.release).toBe('202612-20261215')
    }
    finally {
      ;(config.mapshq.ip as { dir: string }).dir = original
    }
  })
})
