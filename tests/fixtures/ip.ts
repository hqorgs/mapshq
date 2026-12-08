import type { IpRefreshOptions } from '../../app/Data/Ip/refresh'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateRawSync, gzipSync } from 'node:zlib'
import { refreshIpDatabase } from '../../app/Data/Ip/refresh'
import { parseIp } from '../../app/Support/ipAddress'

/**
 * A small IP database for tests (#157), built from files in the exact formats
 * IP2Location and DB-IP publish, so the readers, merge, build and refresh run
 * as they do on the real downloads. The places are invented; no row comes from
 * either dataset.
 */

/** A file for `zipBytes`: its text, or its bytes for a binary file (a shapefile). */
export interface ZipFile { name: string, text?: string, bytes?: Uint8Array, method?: 0 | 8, date?: string }

/** A zip archive of `files` (stored or deflated), with DOS dates from `date` (`YYYY-MM-DD`). */
export function zipBytes(files: ZipFile[]): Uint8Array {
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const data = file.bytes ?? new TextEncoder().encode(file.text ?? '')
    const method = file.method ?? 8
    const body = method === 8 ? new Uint8Array(deflateRawSync(data)) : data
    const crc = Bun.hash.crc32(data) >>> 0
    const [y, m, d] = (file.date ?? '2026-12-01').split('-').map(Number) as [number, number, number]
    const dosDate = ((y - 1980) << 9) | (m << 5) | d
    const name = new TextEncoder().encode(file.name)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034B50, true)
    local.setUint16(4, 20, true)
    local.setUint16(8, method, true)
    local.setUint16(12, dosDate, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, body.byteLength, true)
    local.setUint32(22, data.byteLength, true)
    local.setUint16(26, name.byteLength, true)
    locals.push(new Uint8Array(local.buffer), name, body)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014B50, true)
    central.setUint16(4, 20, true)
    central.setUint16(6, 20, true)
    central.setUint16(10, method, true)
    central.setUint16(14, dosDate, true)
    central.setUint32(16, crc, true)
    central.setUint32(20, body.byteLength, true)
    central.setUint32(24, data.byteLength, true)
    central.setUint16(28, name.byteLength, true)
    central.setUint32(42, offset, true)
    centrals.push(new Uint8Array(central.buffer), name)
    offset += 30 + name.byteLength + body.byteLength
  }
  const directorySize = centrals.reduce((n, part) => n + part.byteLength, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054B50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)]
  const out = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

const dec = (text: string): string => parseIp(text)!.value.toString()
const row = (fields: Array<string | number>): string => fields.map(f => `"${f}"`).join(',')

/** IP2Location DB11 rows: from, to, cc, country, region, city, lat, lng, zip, tz. */
export function db11Csv(family: 4 | 6): string {
  const rows = family === 4
    ? [
        [dec('0.0.0.0'), dec('8.8.7.255'), '-', '-', '-', '-', 0, 0, '-', '-'],
        [dec('8.8.8.0'), dec('8.8.8.255'), 'US', 'United States of America', 'California', 'Example Valley', 37.4, -122.1, '94000', '-07:00'],
        [dec('81.2.0.0'), dec('81.2.255.255'), 'GB', 'United Kingdom of Great Britain and Northern Ireland', 'England', '-', 51.5, -0.12, '-', '+00:00'],
        [dec('81.3.0.0'), dec('81.3.255.255'), 'GB', 'United Kingdom of Great Britain and Northern Ireland', '-', '-', 51.5, -0.12, '-', '+00:00'],
        [dec('193.0.0.0'), dec('193.0.255.255'), 'NL', 'Netherlands (Kingdom of the)', 'Noord-Holland', 'Testdam', 52.37, 4.89, '1000', '+01:00'],
      ]
    : [
        [dec('::ffff:0.0.0.0'), dec('::ffff:255.255.255.255'), 'US', 'United States of America', 'California', 'Mapped Town', 1, 1, '-', '-'],
        [dec('2001:4860::'), dec('2001:4860:ffff:ffff:ffff:ffff:ffff:ffff'), 'US', 'United States of America', 'California', 'Example Valley', 37.4, -122.1, '94000', '-07:00'],
        [dec('2a00:1450::'), dec('2a00:1450:ffff:ffff:ffff:ffff:ffff:ffff'), 'DE', 'Germany', '-', '-', 52.52, 13.4, '-', '+01:00'],
      ]
  return `${rows.map(row).join('\r\n')}\r\n`
}

/** IP2Location ASN LITE rows: from, to, cidr, asn, as. */
export function asnCsv(family: 4 | 6): string {
  const rows = family === 4
    ? [
        [dec('8.8.8.0'), dec('8.8.8.255'), '8.8.8.0/24', 15169, 'Example LLC'],
        [dec('81.2.0.0'), dec('81.3.255.255'), '81.2.0.0/15', 20712, 'Example Ltd'],
        [dec('193.0.0.0'), dec('193.0.255.255'), '193.0.0.0/16', '-', '-'],
      ]
    : [
        [dec('2001:4860::'), dec('2001:4860:ffff:ffff:ffff:ffff:ffff:ffff'), '2001:4860::/32', 15169, 'Example LLC'],
      ]
  return `${rows.map(row).join('\r\n')}\r\n`
}

/** DB-IP City Lite rows: start, end, continent, country, region, city, lat, lng; IPv4 then IPv6. */
export function dbipCityCsv(): string {
  return [
    '5.0.0.0,5.0.0.255,EU,DE,Hessen,Fillstadt,50.1,8.68',
    '8.8.8.0,8.8.8.255,NA,US,California,"Other, Town",37,-122',
    '81.2.0.0,81.2.127.255,EU,GB,England,Fillchester,51.4,-0.2',
    '81.3.0.0,81.3.255.255,EU,FR,Île-de-France,Fillville,48.85,2.35',
    '::,1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff,ZZ,ZZ,,,0,0',
    '2a00:1450::,2a00:1450:ffff:ffff:ffff:ffff:ffff:ffff,EU,DE,Berlin,Fillstadt,52.5,13.4',
    '2c0f::,2c0f:ffff:ffff:ffff:ffff:ffff:ffff:ffff,AF,ZA,Gauteng,Filltown,-26.2,28.04',
  ].join('\n').concat('\n')
}

/** DB-IP ASN Lite rows: start, end, asn, organization; IPv4 then IPv6. */
export function dbipAsnCsv(): string {
  return [
    '5.0.0.0,5.0.0.255,3320,Fill Telekom',
    '8.8.8.0,8.8.8.255,15169,Other LLC',
    '193.0.0.0,193.0.255.255,3333,Fill Registry',
    '2c0f::,2c0f:ffff:ffff:ffff:ffff:ffff:ffff:ffff,37100,Fill Net',
  ].join('\n').concat('\n')
}

const README = { name: 'README_LITE.TXT', text: 'IP2Location LITE test fixture\n' }
const LICENSE = { name: 'LICENSE_LITE.TXT', text: 'CC BY-SA 4.0\n' }

/** The six downloads, keyed as the refresh names them in `<dir>/sources/`, for a release date (`2026-12-01`) and DB-IP month. */
export function ipSourceFiles(date = '2026-12-01'): Record<string, Uint8Array> {
  return {
    'db11-v4.zip': zipBytes([README, { name: 'IP2LOCATION-LITE-DB11.CSV', text: db11Csv(4), date }, LICENSE]),
    'db11-v6.zip': zipBytes([README, { name: 'IP2LOCATION-LITE-DB11.IPV6.CSV', text: db11Csv(6), date }]),
    'asn-v4.zip': zipBytes([{ name: 'IP2LOCATION-LITE-ASN.CSV', text: asnCsv(4), date }]),
    'asn-v6.zip': zipBytes([{ name: 'IP2LOCATION-LITE-ASN.IPV6.CSV', text: asnCsv(6), date, method: 0 }]),
    'dbip-city.csv.gz': new Uint8Array(gzipSync(dbipCityCsv())),
    'dbip-asn.csv.gz': new Uint8Array(gzipSync(dbipAsnCsv())),
  }
}

/** Checks a fixture database passes: it is tiny, and the real canaries are not in it. */
export const FIXTURE_CHECKS: Pick<IpRefreshOptions, 'minRows' | 'canaries'> = {
  minRows: { location4: 1, location6: 1, network4: 1, network6: 1 },
  canaries: [{ address: '8.8.8.8', country: 'US' }, { address: '2001:4860::1', country: 'US' }, { address: '193.0.6.139', country: 'NL' }],
}

/** Build the fixture database into `dir` (with its pointer), as an offline refresh does. Returns its path. */
export async function buildIpFixture(dir: string): Promise<string> {
  const sources = join(dir, 'sources')
  mkdirSync(sources, { recursive: true })
  for (const [name, bytes] of Object.entries(ipSourceFiles()))
    writeFileSync(join(sources, name), bytes)
  const result = await refreshIpDatabase({ dir, offline: true, now: new Date('2026-12-07T00:00:00Z'), ...FIXTURE_CHECKS })
  if (result.status !== 'built')
    throw new Error(`the IP fixture was not built: ${result.reason}`)
  return result.report.file
}
