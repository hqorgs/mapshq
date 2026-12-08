import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { refreshIpDatabase } from '../../app/Jobs/RefreshIpDatabaseJob'
import {
  buildIpDatabase,
  IpLookup,
  isPrivateOrReservedIp,
  parseDbIpCsvLine,
  parseIp,
} from '../../app/Search/Lookup/IpLookup'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mapshq-ip-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('IP geolocation lookup (#157)', () => {
  it('parses IPv4, IPv6 and IPv4-mapped IPv6 addresses and rejects malformed input', () => {
    expect(parseIp('8.8.8.8')).toMatchObject({ version: 4, normalized: '8.8.8.8' })
    expect(parseIp('2001:4860:4860::8888')).toMatchObject({ version: 6 })
    expect(parseIp('::ffff:8.8.8.8')).toMatchObject({ version: 4, normalized: '8.8.8.8' })
    expect(parseIp('256.1.1.1')).toBeNull()
    expect(parseIp('01.2.3.4')).toBeNull()
    expect(parseIp('not-an-ip')).toBeNull()
    expect(parseIp('2001::1::2')).toBeNull()
  })

  it('flags private, loopback, link-local, CGNAT, multicast, documentation and reserved ranges', () => {
    const reserved = [
      '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.1.1',
      '172.16.0.1', '172.31.255.254', '192.0.2.1', '192.168.1.1',
      '198.18.0.1', '198.51.100.42', '203.0.113.5', '224.0.0.1', '255.255.255.255',
      '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1',
      '::ffff:192.168.0.10',
    ]
    for (const addr of reserved) {
      const parsed = parseIp(addr)
      expect(parsed, addr).not.toBeNull()
      expect(isPrivateOrReservedIp(parsed!), addr).toBe(true)
    }

    const pub = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2001:4860:4860::8888', '2606:4700:4700::1111']
    for (const addr of pub) {
      const parsed = parseIp(addr)
      expect(parsed, addr).not.toBeNull()
      expect(isPrivateOrReservedIp(parsed!), addr).toBe(false)
    }
  })

  it('answers exact IPv4 and IPv6 range boundaries and misses outside ranges', () => {
    const dir = tempDir()
    const file = join(dir, 'ip.sqlite')
    const built = buildIpDatabase(file, [
      { start: '8.8.8.0', end: '8.8.8.255', country: 'US', region: 'California', city: 'Mountain View', lat: 37.386051, lng: -122.083851 },
      { start: '185.60.216.0', end: '185.60.216.255', country: 'IE', region: 'Leinster', city: 'Dublin', lat: 53.3498, lng: -6.2603, accuracyRadiusKm: 25 },
      { start: '2001:4860:4860::', end: '2001:4860:4860:ffff:ffff:ffff:ffff:ffff', country: 'US', region: 'California', city: 'Mountain View', lat: 37.386051, lng: -122.083851 },
      { start: '2a00:1450:4001::', end: '2a00:1450:4001:ffff:ffff:ffff:ffff:ffff', country: 'DE', region: 'Hesse', city: 'Frankfurt', lat: 50.1109, lng: 8.6821 },
    ], { version: '2026-12' })
    expect(built.v4Ranges).toBe(2)
    expect(built.v6Ranges).toBe(2)

    const reader = IpLookup.open(file)
    try {
      // Exact start, interior, exact end of IPv4 range
      expect(reader.lookup('8.8.8.0')?.country).toBe('US')
      expect(reader.lookup('8.8.8.8')).toMatchObject({
        ip: '8.8.8.8',
        country: 'US',
        region: 'California',
        city: 'Mountain View',
        location: { lat: 37.386051, lng: -122.083851 },
        accuracy_radius_km: null,
        source: 'db-ip-lite',
      })
      expect(reader.lookup('8.8.8.255')?.country).toBe('US')
      // Immediately before and after range
      expect(reader.lookup('8.8.7.255')).toBeNull()
      expect(reader.lookup('8.8.9.0')).toBeNull()
      // Source-stated accuracy radius is preserved when present
      expect(reader.lookup('185.60.216.35')?.accuracy_radius_km).toBe(25)
      // IPv6 boundaries
      expect(reader.lookup('2001:4860:4860::8888')?.country).toBe('US')
      expect(reader.lookup('2a00:1450:4001:800::200e')?.country).toBe('DE')
      expect(reader.lookup('2a00:1450:4002::1')).toBeNull()
      // Private IP returns null
      expect(reader.lookup('192.168.1.1')).toBeNull()
    }
    finally {
      reader.close()
    }
  })

  it('parses DB-IP Lite CSV lines including quoted fields with commas', () => {
    const rec = parseDbIpCsvLine('1.0.0.0,1.0.0.255,OC,AU,"South Australia","Adelaide, North",-34.9285,138.6007')
    expect(rec).toEqual({
      start: '1.0.0.0',
      end: '1.0.0.255',
      country: 'AU',
      region: 'South Australia',
      city: 'Adelaide, North',
      lat: -34.9285,
      lng: 138.6007,
      accuracyRadiusKm: null,
    })
    expect(parseDbIpCsvLine('10.0.0.0,10.255.255.255,ZZ,ZZ,,,0,0')).toBeNull()
  })

  it('refreshes from gzipped CSV atomically and preserves previous DB if refresh fails', async () => {
    const dir = tempDir()
    const outFile = join(dir, 'ip.sqlite')
    const csvPath = join(dir, 'dbip.csv.gz')
    const csv = [
      '8.8.8.0,8.8.8.255,NA,US,California,Mountain View,37.386051,-122.083851',
      '2001:4860:4860::,2001:4860:4860:ffff:ffff:ffff:ffff:ffff,NA,US,California,Mountain View,37.386051,-122.083851',
    ].join('\n')
    writeFileSync(csvPath, Bun.gzipSync(new TextEncoder().encode(csv)))

    const ok = await refreshIpDatabase({ sourceUrl: csvPath, outFile, version: '2026-12' })
    expect(ok).toMatchObject({ refreshed: true, v4Ranges: 1, v6Ranges: 1, version: '2026-12' })

    // Force a refresh failure (corrupt/empty CSV) and verify previous database stays intact!
    const badCsv = join(dir, 'bad.csv')
    writeFileSync(badCsv, 'not,a,valid,csv\n')
    await expect(refreshIpDatabase({ sourceUrl: badCsv, outFile, version: '2027-01' })).rejects.toThrow()

    const reader = IpLookup.open(outFile)
    try {
      expect(reader.version).toBe('2026-12')
      expect(reader.lookup('8.8.8.8')?.city).toBe('Mountain View')
    }
    finally {
      reader.close()
    }
  })
})
