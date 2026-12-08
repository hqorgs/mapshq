// `buddy bench:ip`: lookup latency and coverage of the IP database behind
// GET /v1/ip (#157), written to docs/benchmarks/ip.md. Times `IpLookup.lookup`,
// both layers, which is all the action does after parsing an address.
import process from 'node:process'
import { cpus } from 'node:os'
import { Database } from 'bun:sqlite'
import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import type { IpAddress } from '../Support/ipAddress'
import { percentiles } from '../Data/bench/addressStore'
import { ipDir, IpLookup, readIpPointer } from '../Search/Lookup/IpLookup'
import { ipv6FromBytes, specialPurpose } from '../Support/ipAddress'

interface Options { file?: string, lookups: number, out: string }

/** A deterministic sequence, so two runs ask the same addresses. */
function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Random public IPv4 addresses, uniform over the space (special-purpose blocks skipped). */
function ipv4Sample(count: number, next: () => number): IpAddress[] {
  const out: IpAddress[] = []
  while (out.length < count) {
    const ip: IpAddress = { family: 4, value: BigInt(Math.floor(next() * 2 ** 32)) }
    if (!specialPurpose(ip))
      out.push(ip)
  }
  return out
}

/**
 * IPv6 addresses inside ranges the database holds: a uniform sample of the
 * 2000::/3 block would land almost only in unallocated space. Each is a
 * random range's start plus a random offset below 2^64, so most fall inside
 * the range or the gap after it.
 */
function ipv6Sample(file: string, count: number, next: () => number): IpAddress[] {
  const db = new Database(file, { readonly: true })
  try {
    const total = (db.query('SELECT count(*) AS n FROM location6').get() as { n: number }).n
    // Pick row numbers first, then read them in one ordered pass over the table.
    const wanted = Array.from({ length: count }, () => Math.floor(next() * total)).sort((a, b) => a - b)
    const out: IpAddress[] = []
    let row = 0
    let w = 0
    for (const { start } of db.query('SELECT start FROM location6 ORDER BY start').iterate() as IterableIterator<{ start: Uint8Array }>) {
      while (w < wanted.length && wanted[w] === row) {
        const offset = BigInt(Math.floor(next() * 2 ** 32)) << 32n
        out.push({ family: 6, value: ipv6FromBytes(start) + offset })
        w++
      }
      if (w >= wanted.length)
        break
      row++
    }
    // Shuffle, so the timed order is not the table's.
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      ;[out[i], out[j]] = [out[j]!, out[i]!]
    }
    return out
  }
  finally {
    db.close()
  }
}

function time(lookup: IpLookup, sample: IpAddress[]): { micros: Float64Array, located: number, city: number, network: number } {
  const micros = new Float64Array(sample.length)
  let located = 0
  let city = 0
  let network = 0
  for (let i = 0; i < sample.length; i++) {
    const start = Bun.nanoseconds()
    const hit = lookup.lookup(sample[i]!)
    micros[i] = (Bun.nanoseconds() - start) / 1000
    if (hit.location) located++
    if (hit.location?.city) city++
    if (hit.network) network++
  }
  return { micros, located, city, network }
}

const us = (n: number): string => n.toFixed(1)
const pct = (n: number, of: number): string => `${(n / of * 100).toFixed(1)}%`

export default defineCommand((cli) => {
  cli
    .command('bench:ip', 'Measure IP database lookup latency and coverage (#157)')
    .option('--file <file>', 'The database to measure (default: the one current.json names)')
    .option('--lookups <n>', 'Addresses per family', { default: 200000 })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/ip.md' })
    .action(async (options: Options) => {
      try {
        let file = options.file
        if (!file) {
          const pointer = readIpPointer()
          if (!pointer)
            throw new Error(`No IP database in ${ipDir()}; run buddy maps:ip first, or pass --file`)
          file = isAbsolute(pointer.file) ? pointer.file : join(ipDir(), pointer.file)
        }
        const lookups = Number(options.lookups)
        const lookup = IpLookup.open(file)
        const next = random(157)
        const v4 = ipv4Sample(lookups, next)
        const v6 = ipv6Sample(file, lookups, next)
        // A first pass over a separate sample warms the page cache the way serving would.
        time(lookup, ipv4Sample(Math.min(lookups, 20000), random(1)))
        const r4 = time(lookup, v4)
        const r6 = time(lookup, v6)
        const p4 = percentiles(r4.micros)
        const p6 = percentiles(r6.micros)
        const { info } = lookup
        lookup.close()

        const stats = info.stats as Record<string, { rows: number, lead: number, fill: number, fillAddedCity?: number }>
        const report = [
          '# IP geolocation lookups',
          '',
          `Measured ${new Date().toISOString().slice(0, 10)} with \`buddy bench:ip --lookups ${lookups}\` (#157) on ${process.platform}/${process.arch}, ${cpus().length} cores, against release \`${info.release}\` (${(statSync(file).size / 1e6).toFixed(0)} MB, built ${info.builtAt}).`,
          '',
          'Times are `IpLookup.lookup`, both layers (location and network), which is all `GET /v1/ip` does after parsing the address. IPv4 addresses are uniform over the public space; IPv6 addresses are random offsets from random ranges in the database, since nearly all of 2000::/3 is unallocated. The page cache was warmed with 20,000 other addresses first.',
          '',
          '## Latency',
          '',
          '| Family | n | mean µs | p50 µs | p95 µs | p99 µs | max µs |',
          '|---|---|---|---|---|---|---|',
          `| IPv4 | ${p4.n} | ${us(p4.mean)} | ${us(p4.p50)} | ${us(p4.p95)} | ${us(p4.p99)} | ${us(p4.max)} |`,
          `| IPv6 | ${p6.n} | ${us(p6.mean)} | ${us(p6.p50)} | ${us(p6.p95)} | ${us(p6.p99)} | ${us(p6.max)} |`,
          '',
          '## Coverage of the sample',
          '',
          '| Family | located | at a city | with an AS |',
          '|---|---|---|---|',
          `| IPv4 | ${pct(r4.located, lookups)} | ${pct(r4.city, lookups)} | ${pct(r4.network, lookups)} |`,
          `| IPv6 | ${pct(r6.located, lookups)} | ${pct(r6.city, lookups)} | ${pct(r6.network, lookups)} |`,
          '',
          '## The database',
          '',
          'From the build report (`meta.stats`). For IPv4, `lead` and `fill` count addresses; for IPv6 they count ranges. `fill` is what DB-IP Lite added where the IP2Location LITE dataset had no city (location) or no AS (network).',
          '',
          '| Table | rows | lead | fill | fill added a city |',
          '|---|---|---|---|---|',
          ...Object.entries(stats).map(([table, s]) => `| ${table} | ${s.rows.toLocaleString('en-US')} | ${s.lead.toLocaleString('en-US')} | ${s.fill.toLocaleString('en-US')} | ${s.fillAddedCity === undefined ? '' : s.fillAddedCity.toLocaleString('en-US')} |`),
          '',
          `Sources: ${info.sources.map(s => `${s.dataset} ${s.version}`).filter((v, i, all) => all.indexOf(v) === i).join(', ')}.`,
          '',
        ].join('\n')
        await Bun.write(path.projectPath(options.out), report)
        log.success(`Wrote ${options.out}: IPv4 p95 ${us(p4.p95)} µs, IPv6 p95 ${us(p6.p95)} µs`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
