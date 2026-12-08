#!/usr/bin/env bun
/**
 * `mapshq` CLI (#188): geocode, suggest, reverse, batch CSV, login and usage
 * built directly on `@mapshq/sdk`. Compiles to a standalone binary via
 * `bun build --compile`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createClient } from '../../sdk/src/index'

export interface CliIo {
  stdout: (line: string) => void
  stderr: (line: string) => void
  env?: Record<string, string | undefined>
  configPath?: string
  fetch?: typeof fetch
}

function defaultConfigPath(): string {
  return join(homedir(), '.config', 'mapshq', 'credentials.json')
}

function readStoredKey(configPath: string): string | null {
  if (!existsSync(configPath)) return null
  try {
    const data = JSON.parse(readFileSync(configPath, 'utf8')) as { key?: string }
    return data.key?.trim() || null
  }
  catch {
    return null
  }
}

function writeStoredKey(configPath: string, key: string): void {
  mkdirSync(dirname(configPath), { recursive: true })
  writeFileSync(configPath, `${JSON.stringify({ key }, null, 2)}\n`, { mode: 0o600 })
}

function parseFlags(argv: string[]): { positional: string[], flags: Record<string, string | boolean> } {
  const positional: string[] = []
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      }
      else {
        const key = arg.slice(2)
        const next = argv[i + 1]
        if (next && !next.startsWith('--') && key !== 'json') {
          flags[key] = next
          i++
        }
        else {
          flags[key] = true
        }
      }
    }
    else {
      positional.push(arg)
    }
  }
  return { positional, flags }
}

/** Run one CLI invocation; returns exit code (0 on success). */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const env = io.env ?? process.env
  const configPath = io.configPath ?? defaultConfigPath()
  const [cmd, ...rest] = argv
  const { positional, flags } = parseFlags(rest)
  const asJson = Boolean(flags.json)

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    io.stdout([
      'Usage: mapshq <command> [args] [options]',
      '',
      'Commands:',
      '  login <api_key>                   Save MapsHQ API key locally (or set MAPSHQ_KEY)',
      '  geocode <query> [--countries=DE]  Forward geocode an address or place',
      '  suggest <prefix> [--limit=5]      Address autocomplete suggestions',
      '  reverse <lat,lng>                 Reverse geocode coordinates',
      '  batch <file.csv> --out <out.ndjson>  Submit a CSV batch job',
      '  usage                             Inspect current monthly plan usage',
      '',
      'Options:',
      '  --json                            Output raw JSON',
      '  --base-url <url>                  Override API base URL (default: MAPSHQ_URL or https://api.mapshq.org)',
    ].join('\n'))
    return 0
  }

  if (cmd === 'login') {
    const key = positional[0]?.trim()
    if (!key) {
      io.stderr('Usage: mapshq login <api_key>')
      return 1
    }
    writeStoredKey(configPath, key)
    io.stdout(asJson ? JSON.stringify({ saved: true, configPath }) : `Saved API key to ${configPath}`)
    return 0
  }

  const key = (typeof flags.key === 'string' ? flags.key : undefined)
    ?? env.MAPSHQ_KEY
    ?? readStoredKey(configPath)
  if (!key) {
    io.stderr('No API key configured. Run `mapshq login <key>` or set MAPSHQ_KEY.')
    return 1
  }

  const baseUrl = (typeof flags['base-url'] === 'string' ? flags['base-url'] : undefined)
    ?? env.MAPSHQ_URL
    ?? 'https://api.mapshq.org'

  const client = createClient({ key, baseUrl, fetch: io.fetch })

  try {
    if (cmd === 'geocode' || cmd === 'search') {
      const q = positional.join(' ').trim()
      if (!q) {
        io.stderr('Usage: mapshq geocode <query>')
        return 1
      }
      const res = await client.search({
        q,
        countries: typeof flags.countries === 'string' ? flags.countries : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : undefined,
      })
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const r of res.results ?? [])
          io.stdout(`${r.label} (${r.coordinates.lat}, ${r.coordinates.lng}) [${r.id}]`)
      }
      return 0
    }

    if (cmd === 'suggest') {
      const q = positional.join(' ').trim()
      if (!q) {
        io.stderr('Usage: mapshq suggest <prefix>')
        return 1
      }
      const res = await client.suggest({
        q,
        countries: typeof flags.countries === 'string' ? flags.countries : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : undefined,
      })
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const s of res.results ?? [])
          io.stdout(`${s.label} [${s.id}]`)
      }
      return 0
    }

    if (cmd === 'reverse') {
      const pair = positional[0] ?? ''
      const [latStr, lngStr] = pair.split(',')
      const lat = Number(latStr)
      const lng = Number(lngStr)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        io.stderr('Usage: mapshq reverse <lat,lng>')
        return 1
      }
      const res = await client.reverse({ lat, lng })
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const r of res.results ?? [])
          io.stdout(`${r.label} [${r.id}]`)
      }
      return 0
    }

    if (cmd === 'usage') {
      const res = await client.usage()
      io.stdout(JSON.stringify(res, null, 2))
      return 0
    }

    if (cmd === 'batch') {
      const file = positional[0]
      if (!file || !existsSync(file)) {
        io.stderr('Usage: mapshq batch <file.csv> [--out results.ndjson]')
        return 1
      }
      const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
      const start = lines[0]?.toLowerCase().includes('address') || lines[0]?.toLowerCase().includes('query') ? 1 : 0
      const rows = lines.slice(start).map(l => ({ q: l.replace(/^"|"$/g, '').trim() })).filter(r => r.q)
      const job = await client.batchCreate({ rows })
      if (typeof flags.out === 'string') {
        writeFileSync(flags.out, `${JSON.stringify(job, null, 2)}\n`)
      }
      io.stdout(asJson ? JSON.stringify(job, null, 2) : `Batch ${job.id}: ${job.status} (${job.rows} rows)`)
      return 0
    }

    io.stderr(`Unknown command: ${cmd}`)
    return 1
  }
  catch (err) {
    io.stderr(err instanceof Error ? err.message : String(err))
    return 1
  }
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2), {
    stdout: s => console.log(s),
    stderr: s => console.error(s),
  })
  process.exit(code)
}
