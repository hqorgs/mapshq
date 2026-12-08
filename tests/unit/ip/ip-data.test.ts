import type { IpRange, LocationRecord, NetworkRecord } from '../../../app/Data/Ip/readers'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildIpDatabase } from '../../../app/Data/Ip/build'
import { ipAttribution, ipDownloads, LOCATION_SOURCES, NETWORK_SOURCES } from '../../../app/Data/Ip/datasets'
import { chooseLocation, chooseNetwork, mergeRanges } from '../../../app/Data/Ip/merge'
import { readDb11, readDbipAsn, readDbipCity, readIp2locationAsn, splitCsvRow, streamLines } from '../../../app/Data/Ip/readers'
import { IpLookup } from '../../../app/Search/Lookup/IpLookup'
import { parseIp } from '../../../app/Support/ipAddress'
import { asnCsv, db11Csv, dbipAsnCsv, dbipCityCsv } from '../../fixtures/ip'

async function* linesOf(text: string): AsyncGenerator<string> {
  yield* text.split(/\r?\n/)
}
async function all<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of it)
    out.push(x)
  return out
}
const v = (text: string): bigint => parseIp(text)!.value
const loc = (country: string, city: string | null = null): LocationRecord => ({ country, region: null, city, postcode: null, lat: null, lng: null })
async function* ranges<T>(list: Array<[string, string, T | null]>): AsyncGenerator<IpRange<T>> {
  for (const [start, end, record] of list)
    yield { start: v(start), end: v(end), record }
}

describe('IP source readers (#157)', () => {
  it('splits CSV rows with quotes, escaped quotes and empty fields', () => {
    expect(splitCsvRow('"a","b,c","d""e",""')).toEqual(['a', 'b,c', 'd"e', ''])
    expect(splitCsvRow('1,2,,x')).toEqual(['1', '2', '', 'x'])
    expect(() => splitCsvRow('"open')).toThrow(/unterminated/)
  })

  it('splits a stream into lines across chunk boundaries', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const part of ['one\ntw', 'o\r\nthr', 'ee'])
          c.enqueue(new TextEncoder().encode(part))
        c.close()
      },
    })
    expect(await all(streamLines(stream))).toEqual(['one', 'two', 'three'])
  })

  it('reads DB11: unknown countries as no data, a city of "-" as country only', async () => {
    const rows = await all(readDb11(linesOf(db11Csv(4)), 4))
    expect(rows.map(r => [r.start, r.record?.country ?? null, r.record?.city ?? null])).toEqual([
      [0n, null, null],
      [v('8.8.8.0'), 'US', 'Example Valley'],
      [v('81.2.0.0'), 'GB', null],
      [v('81.3.0.0'), 'GB', null],
      [v('193.0.0.0'), 'NL', 'Testdam'],
    ])
    expect(rows[1]!.record).toEqual({ country: 'US', region: 'California', city: 'Example Valley', postcode: '94000', lat: 37.4, lng: -122.1 })
  })

  it('keeps only global unicast from IPv6 files, so IPv4-mapped rows are left to the IPv4 tables', async () => {
    const rows = await all(readDb11(linesOf(db11Csv(6)), 6))
    expect(rows.map(r => r.record?.city ?? r.record?.country)).toEqual(['Example Valley', 'DE'])
    const dbip = await all(readDbipCity(linesOf(dbipCityCsv()), 6))
    // The ZZ row below 2000:: is dropped entirely.
    expect(dbip.map(r => r.record?.city)).toEqual(['Fillstadt', 'Filltown'])
  })

  it('reads one family from DB-IP files that hold both', async () => {
    const v4 = await all(readDbipCity(linesOf(dbipCityCsv()), 4))
    expect(v4.map(r => r.record?.city)).toEqual(['Fillstadt', 'Other, Town', 'Fillchester', 'Fillville'])
    expect(v4[0]!.record?.postcode).toBeNull()
    const asn4 = await all(readDbipAsn(linesOf(dbipAsnCsv()), 4))
    expect(asn4.map(r => r.record)).toEqual([{ asn: 3320, name: 'Fill Telekom' }, { asn: 15169, name: 'Other LLC' }, { asn: 3333, name: 'Fill Registry' }])
    const asn6 = await all(readDbipAsn(linesOf(dbipAsnCsv()), 6))
    expect(asn6.map(r => r.record?.asn)).toEqual([37100])
  })

  it('reads ASN LITE, with "-" as no AS', async () => {
    const rows = await all(readIp2locationAsn(linesOf(asnCsv(4)), 4))
    expect(rows.map(r => r.record)).toEqual([{ asn: 15169, name: 'Example LLC' }, { asn: 20712, name: 'Example Ltd' }, null])
  })

  it('refuses rows out of order, overlapping, or with the wrong columns', async () => {
    await expect(all(readDbipAsn(linesOf('5.0.0.0,5.0.0.255,1,a\n5.0.0.128,5.0.1.0,2,b'), 4))).rejects.toThrow(/out of order or overlapping/)
    await expect(all(readDbipAsn(linesOf('5.0.0.9,5.0.0.1,1,a'), 4))).rejects.toThrow(/ends before it starts/)
    await expect(all(readDb11(linesOf('"1","2","US"'), 4))).rejects.toThrow(/3 columns, DB11 has 10/)
    await expect(all(readDbipCity(linesOf('nonsense,5.0.0.1,EU,DE,,,0,0'), 4))).rejects.toThrow(/not an IP address/)
  })
})

describe('merging lead and fill (#157)', () => {
  it('chooses the lead\'s city, else a fill city that agrees on the country', () => {
    expect(chooseLocation(loc('GB', 'London'), loc('GB', 'Leeds'))).toEqual({ side: 'lead', record: loc('GB', 'London') })
    expect(chooseLocation(loc('GB'), loc('GB', 'Leeds'))).toEqual({ side: 'fill', record: loc('GB', 'Leeds') })
    expect(chooseLocation(loc('GB'), loc('FR', 'Paris'))).toEqual({ side: 'lead', record: loc('GB') })
    expect(chooseLocation(null, loc('FR', 'Paris'))).toEqual({ side: 'fill', record: loc('FR', 'Paris') })
    expect(chooseLocation(null, loc('FR'))).toEqual({ side: 'fill', record: loc('FR') })
    expect(chooseLocation(null, null)).toBeNull()
    const net: NetworkRecord = { asn: 1, name: 'a' }
    expect(chooseNetwork(null, net)).toEqual({ side: 'fill', record: net })
    expect(chooseNetwork(net, { asn: 2, name: 'b' })).toEqual({ side: 'lead', record: net })
  })

  it('cuts at every boundary, fills gaps in the lead, and joins equal neighbours', async () => {
    const lead = ranges<LocationRecord>([['1.0.0.0', '1.0.0.255', loc('GB')], ['1.0.1.0', '1.0.1.255', loc('GB')], ['1.0.3.0', '1.0.3.255', loc('NL', 'A')]])
    const fill = ranges<LocationRecord>([['1.0.0.128', '1.0.2.127', loc('GB', 'Leeds')], ['1.0.3.0', '1.0.3.255', loc('NL', 'B')]])
    const merged = await all(mergeRanges(lead, fill, chooseLocation, (a, b) => a.side === b.side && a.record.city === b.record.city && a.record.country === b.record.country))
    expect(merged.map(m => [m.start, m.end, m.chosen?.side ?? null, m.chosen?.record.city ?? null])).toEqual([
      [v('1.0.0.0'), v('1.0.0.127'), 'lead', null],
      // The lead's second range has no city either, so the fill's city runs on through the gap after it.
      [v('1.0.0.128'), v('1.0.2.127'), 'fill', 'Leeds'],
      [v('1.0.3.0'), v('1.0.3.255'), 'lead', 'A'],
    ])
  })
})

describe('the IP database (#157)', () => {
  let dir = ''
  let lookup: IpLookup
  const at = (text: string) => lookup.lookup(parseIp(text)!)

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mapshq-ipdb-'))
    const read = <T>(fn: (lines: AsyncIterable<string>, family: 4 | 6) => AsyncGenerator<IpRange<T>>, text: string, family: 4 | 6) => () => fn(linesOf(text), family)
    const report = await buildIpDatabase({
      file: join(dir, 'ip-test.sqlite'),
      release: 'test-1',
      sources: [{ dataset: 'ip2location-lite-db11', version: '2026-12-01', url: 'fixture', bytes: 1, checks: [] }],
      layers: { location: LOCATION_SOURCES, network: NETWORK_SOURCES },
      input: {
        location: {
          4: () => ({ lead: read(readDb11, db11Csv(4), 4)(), fill: read(readDbipCity, dbipCityCsv(), 4)() }),
          6: () => ({ lead: read(readDb11, db11Csv(6), 6)(), fill: read(readDbipCity, dbipCityCsv(), 6)() }),
        },
        network: {
          4: () => ({ lead: read(readIp2locationAsn, asnCsv(4), 4)(), fill: read(readDbipAsn, dbipAsnCsv(), 4)() }),
          6: () => ({ lead: read(readIp2locationAsn, asnCsv(6), 6)(), fill: read(readDbipAsn, dbipAsnCsv(), 6)() }),
        },
      },
    })
    expect(report.release).toBe('test-1')
    // 81.2.0.0/17 gained a city from DB-IP (32,768 addresses), and 5.0.0.0/24 had no DB11 data (256).
    expect(report.stats.location4).toMatchObject({ lead: 256 + 65_536 - 32_768 + 65_536 + 65_536, fill: 256 + 32_768, fillAddedCity: 256 + 32_768 })
    // IPv6 counts ranges: Example Valley from DB11; Fillstadt and Filltown from DB-IP.
    expect(report.stats.location6).toMatchObject({ lead: 1, fill: 2, fillAddedCity: 2 })
    expect(report.stats.network4).toMatchObject({ lead: 256 + 131_072, fill: 256 + 65_536 })
    lookup = IpLookup.open(report.file)
  })

  afterAll(() => {
    lookup?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('records its release, sources and stats', () => {
    expect(lookup.info).toMatchObject({ release: 'test-1', sources: [{ dataset: 'ip2location-lite-db11' }] })
    expect(lookup.info.stats.location4!.rows).toBeGreaterThan(0)
  })

  it('answers IPv4 from the lead, at both edges of a range and not past them', () => {
    expect(at('8.8.8.0').location).toMatchObject({ city: 'Example Valley', dataset: 'ip2location-lite-db11' })
    expect(at('8.8.8.255').location?.city).toBe('Example Valley')
    expect(at('8.8.8.255').network).toEqual({ asn: 15169, name: 'Example LLC', dataset: 'ip2location-lite-asn' })
    expect(at('8.8.7.255').location).toBeNull()
    expect(at('8.8.9.0')).toEqual({ location: null, network: null })
  })

  it('fills from DB-IP where the lead has no city, only when the countries agree', () => {
    expect(at('81.2.0.1').location).toMatchObject({ country: 'GB', city: 'Fillchester', dataset: 'dbip-city-lite' })
    expect(at('81.2.127.255').location?.city).toBe('Fillchester')
    expect(at('81.2.128.0').location).toMatchObject({ country: 'GB', city: null, region: 'England', dataset: 'ip2location-lite-db11' })
    // DB-IP says France, DB11 says Britain: the lead's country stands.
    expect(at('81.3.4.5').location).toMatchObject({ country: 'GB', city: null, dataset: 'ip2location-lite-db11' })
    expect(at('5.0.0.9').location).toMatchObject({ country: 'DE', city: 'Fillstadt', dataset: 'dbip-city-lite' })
    expect(at('5.0.0.9').network).toEqual({ asn: 3320, name: 'Fill Telekom', dataset: 'dbip-asn-lite' })
    // The lead's AS row was "-": DB-IP's fills it.
    expect(at('193.0.6.139').network).toMatchObject({ asn: 3333, dataset: 'dbip-asn-lite' })
  })

  it('answers IPv6 the same way', () => {
    expect(at('2001:4860:4860::8888').location?.city).toBe('Example Valley')
    expect(at('2001:4860:4860::8888').network?.asn).toBe(15169)
    expect(at('2a00:1450:4001::1').location).toMatchObject({ country: 'DE', city: 'Fillstadt', dataset: 'dbip-city-lite' })
    expect(at('2c0f:1::1').location).toMatchObject({ country: 'ZA', city: 'Filltown' })
    expect(at('2c0f:1::1').network?.asn).toBe(37100)
    expect(at('2001:4861::1')).toEqual({ location: null, network: null })
    expect(at('ffff::1')).toEqual({ location: null, network: null })
  })

  it('refuses a file of another schema', () => {
    const file = join(dir, 'other.sqlite')
    const db = new Database(file, { create: true })
    db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES (\'schema\', \'99\')')
    db.close()
    expect(() => IpLookup.open(file)).toThrow(/schema 99/)
  })
})

describe('IP datasets (#157)', () => {
  it('downloads from the public folder with MD5s, or the account service with a token', () => {
    const open = ipDownloads({ month: '2026-12' })
    expect(open.map(d => d.key)).toEqual(['db11-v4', 'db11-v6', 'asn-v4', 'asn-v6', 'dbip-city', 'dbip-asn'])
    expect(open[0]).toMatchObject({ url: 'https://download.ip2location.com/lite/ip2location/db11/IP2LOCATION-LITE-DB11.CSV.ZIP', md5Url: 'https://download.ip2location.com/lite/ip2location/db11/IP2LOCATION-LITE-DB11.CSV.ZIP.md5' })
    expect(open[4]!.url).toBe('https://download.db-ip.com/free/dbip-city-lite-2026-12.csv.gz')
    const token = ipDownloads({ month: '2026-12', ip2locationToken: 'a&b' })
    expect(token[1]).toMatchObject({ url: 'https://www.ip2location.com/download/?token=a%26b&file=DB11LITECSVIPV6' })
    expect(token[1]!.md5Url).toBeUndefined()
  })

  it('credits each dataset an answer was read from once', () => {
    expect(ipAttribution(['ip2location-lite-db11', 'dbip-asn-lite'])).toBe('MapsHQ uses the IP2Location LITE database for IP geolocation. https://www.ip2location.com; IP Geolocation by DB-IP (https://db-ip.com)')
    expect(ipAttribution(['dbip-city-lite', 'dbip-asn-lite'])).toBe('IP Geolocation by DB-IP (https://db-ip.com)')
    expect(ipAttribution([])).toBe('')
  })
})
