/**
 * The release manifest (#39): what a release is made of, so the release gate
 * (#40), the publisher and the serving box can check it before trusting it.
 *
 * A release is one flat directory, locally under `config.mapshq.artifacts.path`
 * and on object storage under `<prefix>/<release>/`:
 *
 *   streets-<shard>.jsonl.zst     Tier 1 street documents (#34)
 *   places-<shard>.jsonl.zst      Tier 1 places (#29)
 *   postcodes-<shard>.jsonl.zst   Tier 1 postcode areas (#30)
 *   pois-<shard>.jsonl.zst        Tier 1 points of interest (#145)
 *   addr-<cc>.sqlite              Tier 2 store (#35), with addr-<cc>.manifest.json
 *   timezones.sqlite, boundaries.sqlite, countries.geojson, redirects.sqlite
 *   release.json                  the sources it was built from (#44)
 *   gate.json, gate.md            the release gate's report (#40)
 *   manifest.json                 this file, written last
 *
 * Every file is listed with its sha256, size, rows and a content hash: the
 * sha256 of the decompressed bytes for `.zst` files (equal content, equal
 * hash, whatever the compression), of the file itself otherwise. Hashing and
 * counting stream every file, so a multi-gigabyte shard never sits in memory.
 *
 * `latest.json` on object storage names the release the serving box should
 * take. It is written only for a release whose gate report passed, or was
 * overridden with a recorded reason (`latestPointer`).
 */

import { createReadStream, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'
import { config } from '@stacksjs/config'
import type { ManifestFileKind } from './ArtifactKinds'
import { NORMALIZATION_VERSION } from '../Search/normalize'
import { TIER2_FORMAT_VERSION } from '../Search/tier2/codec'
import { needsZstdDecoder } from '../Support/zstd'
import { MANIFEST_FILE_KINDS } from './ArtifactKinds'
import { CLUSTERING_VERSION } from './Clustering'
import { CONFLATION_VERSION } from './Conflation'
import { IMPORTANCE_VERSION } from './Importance'
import { POSTCODES_VERSION } from './Postcodes'

export const MANIFEST_FILE = 'manifest.json'
export const LATEST_FILE = 'latest.json'
export const MANIFEST_VERSION = 1
/** The Tier 1 document schema a release's `.jsonl` files follow (app/Data/StreetDocument.ts). */
export const RELEASE_SCHEMA_VERSION = 1

/** The versions a release was built with. The first three must match what this code reads. */
export interface ManifestVersions {
  schema: number
  normalization: number
  tier2Format: number
  importance: number
  clustering: number
  conflation: number
  postcodes: number
}

/** The versions this code writes and reads. */
export function currentVersions(): ManifestVersions {
  return {
    schema: RELEASE_SCHEMA_VERSION,
    normalization: NORMALIZATION_VERSION,
    tier2Format: TIER2_FORMAT_VERSION,
    importance: IMPORTANCE_VERSION,
    clustering: CLUSTERING_VERSION,
    conflation: CONFLATION_VERSION,
    postcodes: POSTCODES_VERSION,
  }
}

/** Versions a reader cannot work around: a mismatch makes the release unreadable here. */
const READ_VERSIONS = ['schema', 'normalization', 'tier2Format'] as const

export { MANIFEST_FILE_KINDS }
export type { ManifestFileKind }

export interface ManifestFile {
  /** The file name inside the release directory; releases are flat. */
  path: string
  kind: ManifestFileKind
  /** The shard or country the file covers; `all` for release-wide files. */
  shard: string
  bytes: number
  sha256: string
  /** Documents for `.jsonl` files, addresses for a Tier 2 store; null where rows mean nothing. */
  rows: number | null
  contentHash: string
}

export interface CountryCounts {
  addressPoints: number
  interpolated: number
  streets: number
  places: number
  postcodes: number
}

export interface ManifestSource {
  slug: string
  version: string
  updated?: string
  downloaded?: string
  licence: string | null
  credit: string | null
}

export interface ReleaseManifest {
  manifestVersion: number
  release: string
  builtAt: string
  versions: ManifestVersions
  /** The commit of the code that built the release; null when the builder ran outside git. */
  builder: { commit: string | null }
  files: ManifestFile[]
  countries: Record<string, CountryCounts>
  sources: ManifestSource[]
}

export class ManifestError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.length === 1 ? problems[0] : `${problems.length} problems: ${problems.join('; ')}`)
    this.name = 'ManifestError'
  }
}

const RELEASE_ID = /^[\w.-]{1,100}$/
const SHA256 = /^[0-9a-f]{64}$/
const COUNTRY = /^[A-Z]{2}$/

/** What a release file is, by name; null for a name no release contains. */
export function classifyReleaseFile(name: string): { kind: ManifestFileKind, shard: string } | null {
  let m = /^(streets|places|postcodes|pois)(?:-([a-z0-9][a-z0-9-]*))?\.jsonl(?:\.zst)?$/.exec(name)
  if (m)
    return m[1] === 'streets' && !m[2] ? null : { kind: m[1] as ManifestFileKind, shard: m[2] ?? 'all' }
  m = /^addr-([a-z0-9][a-z0-9-]*)\.sqlite$/.exec(name)
  if (m)
    return { kind: 'addr', shard: m[1]! }
  m = /^addr-([a-z0-9][a-z0-9-]*)\.manifest\.json$/.exec(name)
  if (m)
    return { kind: 'addr_manifest', shard: m[1]! }
  if (name === 'prefix.sqlite' || /^prefix-[\w.-]+\.sqlite$/.test(name))
    return { kind: 'prefix', shard: 'all' }
  if (/^tier1-[\w.-]+\.sqlite$/.test(name))
    return { kind: 'tier1', shard: 'all' }
  const fixed: Record<string, ManifestFileKind> = {
    'timezones.sqlite': 'timezones',
    'boundaries.sqlite': 'boundaries',
    'countries.geojson': 'shapes',
    'redirects.sqlite': 'redirects',
    'release.json': 'info',
    'gate.json': 'gate',
    'gate.md': 'gate',
    'coverage.json': 'coverage',
  }
  return fixed[name] ? { kind: fixed[name]!, shard: name === 'gate.md' ? 'md' : 'all' } : null
}

/** How long a gentle read goes on before it rests, in ms. */
const READ_FOR_MS = 50

/**
 * sha256 and size of a file, streamed. `gently` rests half as long as it reads,
 * which leaves a disk that also answers searches a third of its time: read
 * without a pause, a release kept it at its limit for three minutes and some
 * searches of a rollback were refused (#41).
 */
export async function hashFile(file: string, options: { gently?: boolean, readForMs?: number, rest?: (ms: number) => Promise<void> } = {}): Promise<{ sha256: string, bytes: number }> {
  const hasher = new Bun.CryptoHasher('sha256')
  const { readForMs = READ_FOR_MS, rest = Bun.sleep } = options
  let bytes = 0
  let since = performance.now()
  for await (const chunk of createReadStream(file)) {
    hasher.update(chunk as Buffer)
    bytes += (chunk as Buffer).length
    const read = performance.now() - since
    if (options.gently && read >= readForMs) {
      await rest(read / 2)
      since = performance.now()
    }
  }
  return { sha256: hasher.digest('hex'), bytes }
}

/** One pass over a `.jsonl[.zst]` file: its sha256, the sha256 of its content, and its non-empty lines. */
async function describeJsonl(file: string): Promise<{ sha256: string, bytes: number, contentHash: string, rows: number }> {
  const fileHasher = new Bun.CryptoHasher('sha256')
  const contentHasher = new Bun.CryptoHasher('sha256')
  let bytes = 0
  const raw = createReadStream(file)
  raw.on('data', (chunk) => {
    fileHasher.update(chunk as Buffer)
    bytes += (chunk as Buffer).length
  })
  const content = needsZstdDecoder(file) ? raw.pipe(createZstdDecompress()) : raw.pipe(new PassThrough())
  content.on('data', chunk => contentHasher.update(chunk as Buffer))
  const lines = createInterface({ input: content, crlfDelay: Infinity })
  let rows = 0
  try {
    for await (const line of lines) {
      if (line.trim())
        rows++
    }
  }
  finally {
    lines.close()
    raw.destroy()
  }
  return { sha256: fileHasher.digest('hex'), bytes, contentHash: contentHasher.digest('hex'), rows }
}

/** Describes one release file for the manifest. */
export async function describeFile(dir: string, name: string): Promise<ManifestFile> {
  const kind = classifyReleaseFile(name)
  if (!kind)
    throw new ManifestError([`${name} is not a file a release contains`])
  const file = join(dir, name)
  if (name.endsWith('.jsonl') || name.endsWith('.jsonl.zst')) {
    const d = await describeJsonl(file)
    return { path: name, ...kind, bytes: d.bytes, sha256: d.sha256, rows: d.rows, contentHash: d.contentHash }
  }
  const { sha256, bytes } = await hashFile(file)
  let rows: number | null = null
  if (kind.kind === 'addr') {
    const sibling = join(dir, `addr-${kind.shard}.manifest.json`)
    if (existsSync(sibling))
      rows = Number((JSON.parse(readFileSync(sibling, 'utf8')) as { addresses?: number }).addresses ?? 0)
  }
  return { path: name, ...kind, bytes, sha256, rows, contentHash: sha256 }
}

/** The commit of the checkout that runs this, or null outside git. */
export function builderCommit(cwd = process.cwd()): string | null {
  // The builder machine (#38) runs from a release tarball, not a checkout, and passes the commit in.
  const configured = String(config.mapshq.build.commit ?? '')
  if (/^[0-9a-f]{7,40}$/.test(configured))
    return configured
  try {
    const run = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd, stdout: 'pipe', stderr: 'ignore' })
    const sha = run.stdout.toString().trim()
    return run.exitCode === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null
  }
  catch {
    return null
  }
}

export interface BuildManifestInput {
  release: string
  countries: Record<string, CountryCounts>
  sources: ManifestSource[]
  builtAt?: string
  commit?: string | null
}

/**
 * Describes every file of a release directory. A file a release does not
 * contain is refused rather than skipped, so stray build output never ships
 * unlisted; `manifest.json` itself is not listed.
 */
export async function buildManifest(dir: string, input: BuildManifestInput): Promise<ReleaseManifest> {
  if (!existsSync(dir))
    throw new ManifestError([`no release directory at ${dir}`])
  const names = readdirSync(dir).filter(n => n !== MANIFEST_FILE && statSync(join(dir, n)).isFile()).sort()
  const unknown = names.filter(n => !classifyReleaseFile(n))
  if (unknown.length)
    throw new ManifestError(unknown.map(n => `${n} is not a file a release contains`))
  const files: ManifestFile[] = []
  for (const name of names)
    files.push(await describeFile(dir, name))
  const manifest: ReleaseManifest = {
    manifestVersion: MANIFEST_VERSION,
    release: input.release,
    builtAt: input.builtAt ?? new Date().toISOString(),
    versions: currentVersions(),
    builder: { commit: input.commit === undefined ? builderCommit() : input.commit },
    files,
    countries: input.countries,
    sources: [...input.sources].sort((a, b) => a.slug.localeCompare(b.slug)),
  }
  const problems = manifestProblems(manifest)
  if (problems.length)
    throw new ManifestError(problems)
  return manifest
}

/** The manifest with `names` (files added to the release since) described and listed, without hashing the rest again. */
export async function withFiles(dir: string, manifest: ReleaseManifest, names: readonly string[]): Promise<ReleaseManifest> {
  const added: ManifestFile[] = []
  for (const name of names)
    added.push(await describeFile(dir, name))
  const files = [...manifest.files.filter(f => !names.includes(f.path)), ...added].sort((a, b) => a.path.localeCompare(b.path))
  return parseManifest({ ...manifest, files })
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/** Every reason `raw` is not a manifest this code can serve; empty when it is one. */
export function manifestProblems(raw: unknown): string[] {
  const problems: string[] = []
  if (!raw || typeof raw !== 'object')
    return ['the manifest is not a JSON object']
  const m = raw as Partial<ReleaseManifest>
  if (m.manifestVersion !== MANIFEST_VERSION)
    problems.push(`manifest version ${String(m.manifestVersion)}, this code reads ${MANIFEST_VERSION}`)
  if (typeof m.release !== 'string' || !RELEASE_ID.test(m.release))
    problems.push(`release id ${JSON.stringify(m.release)} is not valid`)
  if (typeof m.builtAt !== 'string' || Number.isNaN(Date.parse(m.builtAt)))
    problems.push('builtAt is not a date')
  const versions = m.versions as Partial<ManifestVersions> | undefined
  if (!versions || typeof versions !== 'object') {
    problems.push('versions are missing')
  }
  else {
    const current = currentVersions()
    for (const key of READ_VERSIONS) {
      if (versions[key] !== current[key])
        problems.push(`${key} version ${String(versions[key])}, this code reads ${current[key]}`)
    }
    for (const key of Object.keys(current) as Array<keyof ManifestVersions>) {
      if (!isCount(versions[key]))
        problems.push(`${key} version is not a number`)
    }
  }
  if (!m.builder || typeof m.builder !== 'object' || (m.builder.commit !== null && typeof m.builder.commit !== 'string'))
    problems.push('builder.commit must be a string or null')
  if (!Array.isArray(m.files)) {
    problems.push('files is not a list')
  }
  else {
    const seen = new Set<string>()
    for (const [i, f] of m.files.entries()) {
      const at = typeof f?.path === 'string' ? f.path : `files[${i}]`
      if (typeof f?.path !== 'string' || !classifyReleaseFile(f.path)) {
        problems.push(`${at} is not a file a release contains`)
        continue
      }
      if (seen.has(f.path))
        problems.push(`${at} is listed twice`)
      seen.add(f.path)
      const kind = classifyReleaseFile(f.path)!
      if (f.kind !== kind.kind || f.shard !== kind.shard)
        problems.push(`${at}: kind ${String(f.kind)}/${String(f.shard)}, its name says ${kind.kind}/${kind.shard}`)
      if (typeof f.sha256 !== 'string' || !SHA256.test(f.sha256))
        problems.push(`${at}: sha256 is not a hex digest`)
      if (typeof f.contentHash !== 'string' || !SHA256.test(f.contentHash))
        problems.push(`${at}: contentHash is not a hex digest`)
      if (!isCount(f.bytes))
        problems.push(`${at}: bytes is not a count`)
      if (f.rows !== null && !isCount(f.rows))
        problems.push(`${at}: rows is not a count or null`)
    }
    if (!m.files.some(f => f?.kind === 'streets'))
      problems.push('the release has no streets-<shard>.jsonl files')
    for (const f of m.files) {
      if (f?.kind === 'addr' && !m.files.some(g => g?.kind === 'addr_manifest' && g.shard === f.shard))
        problems.push(`${f.path} has no addr-${f.shard}.manifest.json`)
    }
  }
  if (!m.countries || typeof m.countries !== 'object' || Array.isArray(m.countries)) {
    problems.push('countries is not an object')
  }
  else {
    for (const [code, counts] of Object.entries(m.countries)) {
      if (!COUNTRY.test(code))
        problems.push(`countries: ${code} is not a country code`)
      for (const key of ['addressPoints', 'interpolated', 'streets', 'places', 'postcodes'] as const) {
        if (!isCount((counts as Partial<CountryCounts> | undefined)?.[key]))
          problems.push(`countries.${code}.${key} is not a count`)
      }
    }
  }
  if (!Array.isArray(m.sources)) {
    problems.push('sources is not a list')
  }
  else {
    for (const s of m.sources) {
      if (typeof s?.slug !== 'string' || typeof s.version !== 'string')
        problems.push(`sources: ${JSON.stringify(s)} needs a slug and a version`)
    }
  }
  return problems
}

/** `raw` as a manifest, or a ManifestError naming every problem. */
export function parseManifest(raw: unknown): ReleaseManifest {
  const problems = manifestProblems(raw)
  if (problems.length)
    throw new ManifestError(problems)
  return raw as ReleaseManifest
}

/** The manifest kinds that are Tier 1 documents, loaded into the engine. */
export const TIER1_KINDS: readonly ManifestFileKind[] = ['streets', 'places', 'postcodes', 'pois']

/** Documents the manifest says the release's Tier 1 files hold: what the engine holds once it is loaded. */
export function expectedDocuments(manifest: ReleaseManifest): number {
  return manifest.files.filter(f => TIER1_KINDS.includes(f.kind)).reduce((n, f) => n + (f.rows ?? 0), 0)
}

export function readManifest(dir: string): ReleaseManifest {
  const file = join(dir, MANIFEST_FILE)
  if (!existsSync(file))
    throw new ManifestError([`${dir} has no ${MANIFEST_FILE}`])
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  }
  catch (error) {
    throw new ManifestError([`${file} is not JSON: ${error instanceof Error ? error.message : String(error)}`])
  }
  return parseManifest(raw)
}

/** The manifest's text: what is written and what `latest.json` hashes. */
export function manifestText(manifest: ReleaseManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

/** Writes `manifest.json` atomically, after checking it. */
export function writeManifest(dir: string, manifest: ReleaseManifest): string {
  parseManifest(manifest)
  const file = join(dir, MANIFEST_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, manifestText(manifest))
  renameSync(tmp, file)
  return file
}

export interface VerifyOptions {
  /** Hash every file (default). Off checks presence and sizes only, for a fast check at load time. */
  checksums?: boolean
  /** Check only files of these kinds (default every file): a host leaves out what its engine does not read. */
  kinds?: readonly ManifestFileKind[]
  /** Leave the disk time for others while hashing (`hashFile`): for a host that answers searches meanwhile. */
  gently?: boolean
}

/** Every way the files in `dir` differ from `manifest`; empty when they match. */
export async function verifyRelease(dir: string, manifest: ReleaseManifest, options: VerifyOptions = {}): Promise<string[]> {
  const problems: string[] = []
  for (const f of manifest.files) {
    if (options.kinds && !options.kinds.includes(f.kind))
      continue
    const file = join(dir, f.path)
    if (!existsSync(file)) {
      problems.push(`${f.path} is missing`)
      continue
    }
    const size = statSync(file).size
    if (size !== f.bytes) {
      problems.push(`${f.path} is ${size} bytes, the manifest says ${f.bytes}`)
      continue
    }
    if (options.checksums !== false) {
      const { sha256 } = await hashFile(file, { gently: options.gently })
      if (sha256 !== f.sha256)
        problems.push(`${f.path} has sha256 ${sha256.slice(0, 12)}…, the manifest says ${f.sha256.slice(0, 12)}…`)
    }
  }
  return problems
}

/** What the release gate (#40) concluded; `latest.json` carries it. */
export interface GateVerdict {
  passed: boolean
  at: string
  /** Set when a failing release was accepted anyway: who decided is in the build's record. */
  override?: { reason: string }
}

export interface LatestPointer {
  release: string
  /** sha256 of the release's `manifest.json` as uploaded. */
  manifestSha256: string
  gate: GateVerdict
  publishedAt: string
}

/** The `latest.json` for a release, refused unless its gate passed or was overridden with a reason. */
export function latestPointer(manifest: ReleaseManifest, gate: GateVerdict, now = new Date()): LatestPointer {
  if (!gate.passed && !gate.override?.reason?.trim())
    throw new ManifestError([`release ${manifest.release} did not pass the release gate; latest.json is not moved`])
  return {
    release: manifest.release,
    manifestSha256: new Bun.CryptoHasher('sha256').update(manifestText(manifest)).digest('hex'),
    gate,
    publishedAt: now.toISOString(),
  }
}

export function parseLatestPointer(raw: unknown): LatestPointer {
  const p = raw as Partial<LatestPointer> | null
  if (!p || typeof p.release !== 'string' || !RELEASE_ID.test(p.release) || typeof p.manifestSha256 !== 'string' || !SHA256.test(p.manifestSha256) || !p.gate || typeof p.gate.passed !== 'boolean')
    throw new ManifestError(['latest.json is not a release pointer'])
  if (!p.gate.passed && !p.gate.override?.reason)
    throw new ManifestError([`latest.json names ${p.release}, which did not pass the release gate`])
  return p as LatestPointer
}
