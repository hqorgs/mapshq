/**
 * The IP datasets' CSV files as sorted ranges (#157).
 *
 * Every reader yields `{ start, end, record }` in address order, `record`
 * null where the source knows the range but has nothing for it (IP2Location's
 * `-`, DB-IP's `ZZ`). The IPv6 readers keep only global unicast, `2000::/3`:
 * nothing outside it is ever looked up (IPv4-mapped addresses are looked up
 * as IPv4, and the rest is special-purpose or unallocated), and DB-IP labels
 * vast unallocated blocks there with a country.
 *
 * The readers check what they are given: rows must be in order without
 * overlaps, every address must parse, and a file with a different column
 * count is refused, so a changed upstream format fails the build instead of
 * filling the database with nonsense.
 */

import type { IpFamily } from '../../Support/ipAddress'
import { parseIp } from '../../Support/ipAddress'

export interface IpRange<T> {
  start: bigint
  end: bigint
  record: T | null
}

export interface LocationRecord {
  /** ISO 3166-1 alpha-2, upper case. */
  country: string
  region: string | null
  city: string | null
  postcode: string | null
  lat: number | null
  lng: number | null
}

export interface NetworkRecord {
  asn: number
  name: string
}

/** The lines of a byte stream, without their line endings. */
export async function* streamLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of stream) {
    const text = rest + decoder.decode(chunk, { stream: true })
    let from = 0
    let nl = text.indexOf('\n', from)
    while (nl >= 0) {
      const end = nl > from && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl
      yield text.slice(from, end)
      from = nl + 1
      nl = text.indexOf('\n', from)
    }
    rest = text.slice(from)
  }
  rest += decoder.decode()
  if (rest)
    yield rest.endsWith('\r') ? rest.slice(0, -1) : rest
}

/** One CSV row: fields optionally in double quotes, `""` inside quotes for a quote. */
export function splitCsvRow(line: string): string[] {
  const out: string[] = []
  let i = 0
  const n = line.length
  while (i <= n) {
    if (line.charCodeAt(i) === 34) {
      let value = ''
      i++
      while (i < n) {
        const q = line.indexOf('"', i)
        if (q < 0)
          throw new Error(`unterminated quote in CSV row: ${line.slice(0, 120)}`)
        value += line.slice(i, q)
        if (line.charCodeAt(q + 1) === 34) {
          value += '"'
          i = q + 2
          continue
        }
        i = q + 1
        break
      }
      out.push(value)
      if (i < n && line.charCodeAt(i) !== 44)
        throw new Error(`text after a quoted field in CSV row: ${line.slice(0, 120)}`)
      i++
    }
    else {
      const comma = line.indexOf(',', i)
      const end = comma < 0 ? n : comma
      out.push(line.slice(i, end))
      i = end + 1
    }
  }
  return out
}

const GLOBAL_START = 0x2000n << 112n
const GLOBAL_END = (0x4000n << 112n) - 1n

function present(value: string | undefined): string | null {
  const v = value?.trim()
  return v && v !== '-' ? v : null
}

function coordinate(text: string | undefined, max: number): number | null {
  const v = Number(text)
  return Number.isFinite(v) && Math.abs(v) <= max ? v : null
}

class RangeOrder {
  private last = -1n
  constructor(private readonly file: string) {}
  check(start: bigint, end: bigint, line: number): void {
    if (end < start)
      throw new Error(`${this.file} line ${line}: range ends before it starts`)
    if (start <= this.last)
      throw new Error(`${this.file} line ${line}: ranges out of order or overlapping`)
    this.last = end
  }
}

/** The part of an IPv6 range inside global unicast `2000::/3`, if any. */
function* globalUnicast<T>(range: IpRange<T>): Generator<IpRange<T>> {
  if (range.end < GLOBAL_START || range.start > GLOBAL_END)
    return
  yield {
    ...range,
    start: range.start < GLOBAL_START ? GLOBAL_START : range.start,
    end: range.end > GLOBAL_END ? GLOBAL_END : range.end,
  }
}

/**
 * IP2Location LITE DB11: `"from","to","cc","country","region","city","lat","lng","zip","tz"`,
 * addresses as decimal integers. Unknown fields are `-`; a city of `-` with a
 * country keeps the country (and IP2Location's capital-city point).
 */
export async function* readDb11(lines: AsyncIterable<string>, family: IpFamily, file = 'IP2Location DB11'): AsyncGenerator<IpRange<LocationRecord>> {
  const order = new RangeOrder(file)
  let line = 0
  for await (const text of lines) {
    line++
    if (!text)
      continue
    const f = splitCsvRow(text)
    if (f.length !== 10)
      throw new Error(`${file} line ${line}: ${f.length} columns, DB11 has 10`)
    const start = BigInt(f[0]!)
    const end = BigInt(f[1]!)
    order.check(start, end, line)
    const country = present(f[2])
    const record: LocationRecord | null = country
      ? {
          country: country.toUpperCase(),
          region: present(f[4]),
          city: present(f[5]),
          postcode: present(f[8]),
          lat: coordinate(f[6], 90),
          lng: coordinate(f[7], 180),
        }
      : null
    const range = { start, end, record }
    if (family === 6)
      yield* globalUnicast(range)
    else
      yield range
  }
}

/** IP2Location ASN LITE: `"from","to","cidr","asn","as"`, decimal addresses, `-` when unknown. */
export async function* readIp2locationAsn(lines: AsyncIterable<string>, family: IpFamily, file = 'IP2Location ASN'): AsyncGenerator<IpRange<NetworkRecord>> {
  const order = new RangeOrder(file)
  let line = 0
  for await (const text of lines) {
    line++
    if (!text)
      continue
    const f = splitCsvRow(text)
    if (f.length !== 5)
      throw new Error(`${file} line ${line}: ${f.length} columns, ASN LITE has 5`)
    const start = BigInt(f[0]!)
    const end = BigInt(f[1]!)
    order.check(start, end, line)
    const asn = Number(present(f[3]))
    const record = Number.isInteger(asn) && asn > 0 ? { asn, name: present(f[4]) ?? '' } : null
    const range = { start, end, record }
    if (family === 6)
      yield* globalUnicast(range)
    else
      yield range
  }
}

/** The address in a DB-IP row, of the family wanted, or undefined for a row of the other family. */
function dbipAddress(text: string, family: IpFamily, file: string, line: number): bigint | undefined {
  const isV6 = text.includes(':')
  if ((family === 6) !== isV6)
    return undefined
  const ip = parseIp(text)
  if (!ip)
    throw new Error(`${file} line ${line}: ${text} is not an IP address`)
  return ip.value
}

/**
 * DB-IP IP to City Lite: `start,end,continent,country,region,city,lat,lng`,
 * addresses as text, both families in one file (IPv4 first). `ZZ` is unknown.
 */
export async function* readDbipCity(lines: AsyncIterable<string>, family: IpFamily, file = 'DB-IP City Lite'): AsyncGenerator<IpRange<LocationRecord>> {
  const order = new RangeOrder(file)
  let line = 0
  for await (const text of lines) {
    line++
    if (!text)
      continue
    const f = splitCsvRow(text)
    if (f.length !== 8)
      throw new Error(`${file} line ${line}: ${f.length} columns, IP to City Lite has 8`)
    const start = dbipAddress(f[0]!, family, file, line)
    if (start === undefined) {
      if (family === 4)
        break // IPv6 rows follow the IPv4 ones: nothing more to read
      continue
    }
    const end = dbipAddress(f[1]!, family, file, line)!
    order.check(start, end, line)
    const country = present(f[3])
    const known = country && country !== 'ZZ'
    const record: LocationRecord | null = known
      ? { country: country.toUpperCase(), region: present(f[4]), city: present(f[5]), postcode: null, lat: coordinate(f[6], 90), lng: coordinate(f[7], 180) }
      : null
    const range = { start, end, record }
    if (family === 6)
      yield* globalUnicast(range)
    else
      yield range
  }
}

/** DB-IP IP to ASN Lite: `start,end,asn,organization`, both families in one file. */
export async function* readDbipAsn(lines: AsyncIterable<string>, family: IpFamily, file = 'DB-IP ASN Lite'): AsyncGenerator<IpRange<NetworkRecord>> {
  const order = new RangeOrder(file)
  let line = 0
  for await (const text of lines) {
    line++
    if (!text)
      continue
    const f = splitCsvRow(text)
    if (f.length !== 4)
      throw new Error(`${file} line ${line}: ${f.length} columns, IP to ASN Lite has 4`)
    const start = dbipAddress(f[0]!, family, file, line)
    if (start === undefined) {
      if (family === 4)
        break
      continue
    }
    const end = dbipAddress(f[1]!, family, file, line)!
    order.check(start, end, line)
    const asn = Number(f[2])
    const range = { start, end, record: Number.isInteger(asn) && asn > 0 ? { asn, name: present(f[3]) ?? '' } : null }
    if (family === 6)
      yield* globalUnicast(range)
    else
      yield range
  }
}
