#!/usr/bin/env bun
/**
 * `mapshq` CLI (#188): geocode, suggest, reverse, batch CSV, login and usage
 * built directly on `@mapshq/sdk`. Compiles to a standalone binary via
 * `bun build --compile`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createClient, MapsHQError } from '../../sdk/src/index'
import type { ResponseFormat } from '../../sdk/src/types'

const KEYLESS_COMMANDS = new Set(['suggest', 'retrieve'])

function formatResultLine(item: unknown): string {
  const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
  const label = typeof r.text === 'string' ? r.text : typeof r.label === 'string' ? r.label : ''
  const id = typeof r.id === 'string' ? r.id : ''
  const coords = r.coordinates as { lat?: number, lng?: number } | undefined
  const center = Array.isArray(r.center) && r.center.length >= 2 ? r.center as [number, number] : undefined
  const lat = coords?.lat ?? center?.[1]
  const lng = coords?.lng ?? center?.[0]
  const coordPart = typeof lat === 'number' && typeof lng === 'number' ? ` (${lat}, ${lng})` : ''
  const idPart = id ? ` [${id}]` : ''
  return `${label || id || JSON.stringify(r)}${coordPart}${idPart}`
}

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
      '  login <api_key>                     Save MapsHQ API key locally (or set MAPSHQ_KEY)',
      '  geocode <query> [--countries=DE]    Forward geocode an address or place',
      '  suggest <prefix> [--limit=5]        Address autocomplete suggestions (works keyless)',
      '  retrieve <id> [--language=en]       Fetch full place details by ID (works keyless)',
      '  reverse <lat,lng> [--radius=200]    Reverse geocode coordinates',
      '  verify --line="..." --country=US    Verify and normalize a postal address',
      '  bulk <file.csv|json> [--mode=geocode|verify]  Synchronous bulk geocode/verify (<=50)',
      '  batch <file.csv> [--out out.json]   Submit an async CSV batch job',
      '  token [--scopes=geocode] [--ttl=900] [--rps=10]  Mint a short-lived client token',
      '  usage                               Inspect current monthly plan usage',
      '',
      'Options:',
      '  --json                              Output raw JSON',
      '  --format <json|geojson>             Response format (geocoding commands)',
      '  --fields <a,b,c>                    Project specific result fields',
      '  --idempotency-key <key>             Idempotency-Key header for POST commands',
      '  --base-url <url>                    Override API base URL (default: MAPSHQ_URL or https://api.mapshq.org)',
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
  if (!key && !KEYLESS_COMMANDS.has(cmd)) {
    io.stderr('No API key configured. Run `mapshq login <key>` or set MAPSHQ_KEY. (Tip: `suggest` and `retrieve` work keyless within the free hourly limit.)')
    return 1
  }

  const baseUrl = (typeof flags['base-url'] === 'string' ? flags['base-url'] : undefined)
    ?? env.MAPSHQ_URL
    ?? 'https://api.mapshq.org'

  const format: ResponseFormat | undefined = flags.format === 'geojson'
    ? 'geojson'
    : flags.format === 'json'
      ? 'json'
      : undefined
  const fields = typeof flags.fields === 'string' ? flags.fields : undefined
  const language = typeof flags.language === 'string' ? flags.language : undefined
  const idempotencyKey = typeof flags['idempotency-key'] === 'string' ? flags['idempotency-key'] : undefined
  const reqOpts = idempotencyKey ? { idempotencyKey } : undefined
  const emitJson = asJson || format === 'geojson'

  const client = createClient({ key: key ?? undefined, baseUrl, fetch: io.fetch })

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
        language,
        types: typeof flags.types === 'string' ? flags.types : undefined,
        categories: typeof flags.categories === 'string' ? flags.categories : undefined,
        format,
        fields,
      })
      if (emitJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const r of res.results ?? [])
          io.stdout(formatResultLine(r))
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
        language,
        types: typeof flags.types === 'string' ? flags.types : undefined,
        categories: typeof flags.categories === 'string' ? flags.categories : undefined,
        format,
        fields,
      })
      if (emitJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const s of res.results ?? [])
          io.stdout(formatResultLine(s))
      }
      return 0
    }

    if (cmd === 'retrieve') {
      const placeId = positional[0]?.trim()
      if (!placeId) {
        io.stderr('Usage: mapshq retrieve <id>')
        return 1
      }
      const res = await client.retrieve(placeId, { language, format, fields })
      if (emitJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        const items = res.results ?? (res.result ? [res.result] : [])
        for (const r of items)
          io.stdout(formatResultLine(r))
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
      const res = await client.reverse({
        lat,
        lng,
        radius: typeof flags.radius === 'string' ? Number(flags.radius) : undefined,
        language,
        types: typeof flags.types === 'string' ? flags.types : undefined,
        categories: typeof flags.categories === 'string' ? flags.categories : undefined,
        format,
        fields,
      })
      if (emitJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        for (const r of res.results ?? [])
          io.stdout(formatResultLine(r))
      }
      return 0
    }

    if (cmd === 'verify') {
      const country = typeof flags.country === 'string' ? flags.country : undefined
      const address = (typeof flags.line === 'string' ? flags.line : undefined)
        ?? (typeof flags.address === 'string' ? flags.address : undefined)
        ?? (positional.length > 0 ? positional.join(' ').trim() : undefined)
      const street = typeof flags.street === 'string' ? flags.street : undefined
      const houseNumber = (typeof flags['house-number'] === 'string' ? flags['house-number'] : undefined)
        ?? (typeof flags.house_number === 'string' ? flags.house_number : undefined)
      const unit = typeof flags.unit === 'string' ? flags.unit : undefined
      const city = typeof flags.city === 'string' ? flags.city : undefined
      const state = (typeof flags.region === 'string' ? flags.region : undefined)
        ?? (typeof flags.state === 'string' ? flags.state : undefined)
      const postalCode = (typeof flags['postal-code'] === 'string' ? flags['postal-code'] : undefined)
        ?? (typeof flags.postalCode === 'string' ? flags.postalCode : undefined)
        ?? (typeof flags.postal_code === 'string' ? flags.postal_code : undefined)
        ?? (typeof flags.postcode === 'string' ? flags.postcode : undefined)

      if (!address && !street && !postalCode && !city) {
        io.stderr('Usage: mapshq verify --line="..." --city="..." --postal-code="..." --country=US')
        return 1
      }
      const res = await client.verify({
        line: address,
        street,
        house_number: houseNumber,
        unit,
        city,
        region: state,
        postalCode,
        country,
        language,
      })
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        const verdict = res.deliverability?.verdict ?? res.status ?? (res.result ? 'matched' : 'unmatched')
        const corrected = res.deliverability?.corrected_fields?.length
          ? ` (corrected: ${res.deliverability.corrected_fields.join(', ')})`
          : ''
        io.stdout(`Verdict: ${verdict}${corrected}`)
        if (res.result) io.stdout(formatResultLine(res.result))
      }
      return 0
    }

    if (cmd === 'bulk') {
      const file = positional[0]
      if (!file || !existsSync(file)) {
        io.stderr('Usage: mapshq bulk <file.csv|file.json> [--mode=geocode|verify]')
        return 1
      }
      const mode = flags.mode === 'verify' ? 'verify' : 'geocode'
      const raw = readFileSync(file, 'utf8').trim()
      let items: unknown[]
      if (file.endsWith('.json') || raw.startsWith('[') || raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as unknown
        items = Array.isArray(parsed)
          ? parsed
          : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items))
              ? (parsed as { items: unknown[] }).items
              : []
      }
      else {
        const lines = raw.split(/\r?\n/).filter(Boolean)
        const start = lines[0]?.toLowerCase().includes('address') || lines[0]?.toLowerCase().includes('query') ? 1 : 0
        const cleaned = lines.slice(start).map(l => l.replace(/^"|"$/g, '').trim()).filter(Boolean)
        items = mode === 'verify' ? cleaned.map(line => ({ line })) : cleaned
      }
      const countries = typeof flags.countries === 'string' ? flags.countries : undefined
      const limit = typeof flags.limit === 'string' ? Number(flags.limit) : undefined

      const res = mode === 'verify'
        ? await client.bulkVerify({ items: items as Array<Record<string, unknown>>, countries, language }, reqOpts)
        : await client.bulkGeocode({ items: items as Array<string | Record<string, unknown>>, countries, language, limit }, reqOpts)

      if (typeof flags.out === 'string') {
        writeFileSync(flags.out, `${JSON.stringify(res, null, 2)}\n`)
      }
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        io.stdout(`Bulk ${mode}: ${res.summary.succeeded}/${res.summary.total} succeeded (${res.summary.failed} failed)`)
      }
      return 0
    }

    if (cmd === 'token') {
      const scopes = typeof flags.scopes === 'string'
        ? flags.scopes.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
      const origins = typeof flags.origins === 'string'
        ? flags.origins.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
      const ttl = typeof flags.ttl === 'string' ? Number(flags.ttl) : undefined
      const subject = typeof flags.subject === 'string' ? flags.subject : undefined
      const rps = typeof flags.rps === 'string' ? Number(flags.rps) : undefined

      const res = await client.createToken({
        scopes,
        ttl_seconds: ttl,
        origins,
        subject,
        rate_per_second: rps,
      }, reqOpts)
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2))
      }
      else {
        io.stdout(`${res.token}\nExpires: ${res.expires_at} (${res.expires_in}s) | Scopes: ${res.scopes.join(', ')}`)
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
      const countries = typeof flags.countries === 'string'
        ? flags.countries.split(',').map(s => s.trim()).filter(Boolean)
        : undefined
      const job = await client.batchCreate({ rows, countries, language }, reqOpts)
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
    if (err instanceof MapsHQError) {
      const suffix = err.signupUrl ? ` (Sign up: ${err.signupUrl})` : err.upgradeUrl ? ` (Upgrade: ${err.upgradeUrl})` : ''
      io.stderr(`${err.message}${suffix}`)
      return 1
    }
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
