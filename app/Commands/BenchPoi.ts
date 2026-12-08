// `buddy bench:poi`: the point-of-interest benchmark (#145). Counts the
// Overture places of the launch countries, measures Typesense memory per
// point-of-interest document on real samples, and writes the decision table
// to docs/benchmarks/poi.md.
import type { PoiCountRow } from '../Data/bench/poi'
import type { Reading } from '../Data/bench/indexRam'
import type { PoiRow } from '../Data/Pois'
import process from 'node:process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { defineCommand, log } from '@stacksjs/cli'
import { config } from '@stacksjs/config'
import { path } from '@stacksjs/path'
import { useTypesense } from '@stacksjs/search-engine'
import { ExitCode } from '@stacksjs/types'
import { slope } from '../Data/bench/indexRam'
import { BENCH_API_KEY, BENCH_PORT, countLines, LocalTypesense } from '../Data/bench/localTypesense'
import { CONFIDENCE_CUTOFFS, documentsAtOrAbove, importanceHistogram, kept, PAGE_CACHE_BYTES, POI_BUDGET_BYTES, POI_SAMPLES, poiCountSql, poiGoldenFixtureSql, TIER2_BYTES } from '../Data/bench/poi'
import { duckdbExec, duckdbRows } from '../Data/duckdb'
import { overturePlacesPath, placeCountry, poiRowsSql, toPoiDocument } from '../Data/Pois'
import type { StreetDocument } from '../Search/StreetIndex'
import { toSearchDocument } from '../Data/StreetDocument'
import { readGoldenFile } from '../Search/goldenSearch'
import { TypesenseStreetIndex } from '../Search/TypesenseStreetIndex'
import { importanceCutoff } from '../Jobs/BuildPoisJob'

interface Options { release: string, count: boolean, extract: boolean, measure: boolean, out: string, goldenFixture: boolean }

interface Measured { id: string, label: string, documents: number, readings: Reading[], bytesPerDoc: number, overheadBytes: number, docsPerSecond: number }

const CACHE = (): string => path.projectPath('storage/framework/cache/bench/poi')
const countsFile = (release: string): string => `${CACHE()}/counts-${release}.parquet`
const sampleFile = (id: string): string => `${CACHE()}/${id}.jsonl`
const measuredFile = (): string => `${CACHE()}/measured.json`

/** The real places behind the points-of-interest golden rows, for tests/golden/poi.test.ts. */
const GOLDEN_FIXTURE = 'tests/fixtures/poi-golden.jsonl'

async function goldenFixture(release: string): Promise<void> {
  const targets = readGoldenFile(path.projectPath('tests/golden/poi.jsonl'))
  log.info(`golden fixture: reading the places behind ${targets.length} rows from the places theme...`)
  const lines: string[] = []
  for await (const row of duckdbRows<PoiRow>(poiGoldenFixtureSql(overturePlacesPath(release), targets), { s3: true }))
    lines.push(JSON.stringify(row))
  writeFileSync(path.projectPath(GOLDEN_FIXTURE), `${lines.join('\n')}\n`)
  log.info(`golden fixture: ${lines.length.toLocaleString()} places in ${GOLDEN_FIXTURE}`)
}

async function count(release: string): Promise<void> {
  if (existsSync(countsFile(release))) {
    log.info('counts: already aggregated')
    return
  }
  log.info('counts: aggregating the places theme (one pass over the bucket)...')
  await duckdbExec(poiCountSql(overturePlacesPath(release), countsFile(release)), { s3: true })
}

/**
 * Keeps the first `limit` complete lines of an interrupted extract as the
 * sample, streaming them into `file`; false when it holds fewer. A run stopped
 * part-way (the OOM guard, a lost connection) keeps what it wrote, since any
 * `limit` documents of the read make a fair sample.
 */
async function completePart(part: string, file: string, limit: number): Promise<boolean> {
  if (!existsSync(part))
    return false
  const tmp = `${file}.tmp`
  const writer = Bun.file(tmp).writer()
  let n = 0
  let rest = ''
  const decoder = new TextDecoder()
  read: for await (const chunk of Bun.file(part).stream()) {
    const split = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = split.pop() ?? ''
    for (const line of split) {
      if (!line)
        continue
      writer.write(`${line}\n`)
      if (++n === limit)
        break read
    }
  }
  await writer.end()
  if (n < limit) {
    rmSync(tmp, { force: true })
    return false
  }
  renameSync(tmp, file)
  rmSync(part, { force: true })
  return true
}

async function extract(release: string): Promise<void> {
  for (const sample of POI_SAMPLES) {
    const file = sampleFile(sample.id)
    const part = `${file}.part`
    if (existsSync(file)) {
      log.info(`${sample.id}: already extracted`)
      continue
    }
    if (await completePart(part, file, sample.limit)) {
      log.info(`${sample.id}: ${sample.limit.toLocaleString()} documents from the earlier, interrupted read`)
      continue
    }
    log.info(`${sample.id}: building up to ${sample.limit.toLocaleString()} documents from the places theme...`)
    const wanted = new Set([sample.country])
    const writer = Bun.file(part).writer()
    let n = 0
    for await (const row of duckdbRows<PoiRow>(poiRowsSql(overturePlacesPath(release), [sample.country], 0, sample.bounds), { s3: true })) {
      const country = placeCountry(row, wanted)
      const doc = country ? toPoiDocument(row, country) : null
      if (!doc)
        continue
      writer.write(`${JSON.stringify(toSearchDocument(doc))}\n`)
      // Stopping the stream ends the DuckDB process (app/Data/duckdb.ts).
      if (++n === sample.limit)
        break
    }
    await writer.end()
    renameSync(part, file)
    log.info(`${sample.id}: ${n.toLocaleString()} documents`)
  }
}

/**
 * Imports a sample in quarters through `TypesenseStreetIndex` itself, so the
 * collection is created from `STREET_COLLECTION_SCHEMA` and every document is
 * stored exactly as production stores it, reading memory before and after each.
 */
async function measureSample(engine: LocalTypesense, index: TypesenseStreetIndex, release: string, file: string): Promise<{ readings: Reading[], docsPerSecond: number }> {
  await index.createRelease(release)
  const total = await countLines(file)
  const marks = [0.25, 0.5, 0.75, 1].map(f => Math.round(total * f))
  const readings: Reading[] = [{ documents: 0, activeBytes: await engine.activeBytes() }]
  let batch: StreetDocument[] = []
  let done = 0
  let importMs = 0
  const flush = async (): Promise<void> => {
    if (!batch.length)
      return
    const t = performance.now()
    const result = await index.import(release, batch)
    importMs += performance.now() - t
    if (result.failed)
      throw new Error(`import failed for ${result.failed} documents, first: ${result.errors[0]}`)
    batch = []
  }
  let rest = ''
  const decoder = new TextDecoder()
  for await (const chunk of Bun.file(file).stream()) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      if (!line)
        continue
      batch.push(JSON.parse(line) as StreetDocument)
      done++
      if (batch.length >= 10_000)
        await flush()
      if (marks.includes(done)) {
        await flush()
        readings.push({ documents: done, activeBytes: await engine.activeBytes() })
        log.info(`  ${done.toLocaleString()} documents: ${(readings.at(-1)!.activeBytes / 1e6).toFixed(0)} MB active`)
      }
    }
  }
  await flush()
  return { readings, docsPerSecond: done / (importMs / 1000) }
}

async function measure(): Promise<void> {
  const engine = new LocalTypesense(`${CACHE()}/typesense-data`)
  // The production driver, pointed at the local server before its first call (it reads the connection once).
  config.searchEngine.typesense = { ...config.searchEngine.typesense, host: '127.0.0.1', port: BENCH_PORT, protocol: 'http', apiKey: BENCH_API_KEY }
  const index = new TypesenseStreetIndex(await useTypesense())
  const results: Measured[] = []
  try {
    for (const sample of POI_SAMPLES) {
      log.info(`${sample.id}: measuring`)
      await engine.start()
      const { readings, docsPerSecond } = await measureSample(engine, index, `bench-${sample.id}`, sampleFile(sample.id))
      await engine.stop()
      const fit = slope(readings)
      results.push({ id: sample.id, label: sample.label, documents: readings.at(-1)!.documents, readings, bytesPerDoc: fit.bytesPerDoc, overheadBytes: fit.interceptBytes, docsPerSecond })
    }
  }
  finally {
    await engine.stop().catch(() => {})
  }
  writeFileSync(measuredFile(), `${JSON.stringify(results, null, 2)}\n`)
}

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US')
const gb = (b: number): string => `${(b / 1e9).toFixed(2)} GB`
const mb = (b: number): string => `${(b / 1e6).toFixed(0)} MB`
const pct = (a: number, b: number): string => (b ? `${((a / b) * 100).toFixed(1)}%` : 'n/a')

async function report(release: string, out: string): Promise<{ docs: number, bytes: number, fits: boolean }> {
  const rows = (await Array.fromAsync(duckdbRows<PoiCountRow>(`SELECT * FROM read_parquet('${countsFile(release)}')`))).map(r => ({ ...r, conf: Number(r.conf), n: Number(r.n), nsources: Number(r.nsources), branded: Boolean(r.branded) }))
  const measured = JSON.parse(readFileSync(measuredFile(), 'utf8')) as Measured[]
  const launch = new Set(config.mapshq.countries)
  const minConfidence = config.mapshq.poi.minConfidence
  const maxDocuments = config.mapshq.poi.maxDocuments
  const worst = Math.max(...measured.map(m => m.bytesPerDoc))
  const weighted = measured.reduce((s, m) => s + m.bytesPerDoc * m.documents, 0) / measured.reduce((s, m) => s + m.documents, 0)

  const sum = (pick: (r: PoiCountRow) => boolean): number => rows.filter(pick).reduce((s, r) => s + r.n, 0)
  const inLaunch = (r: PoiCountRow): boolean => launch.has(r.country)
  const read = sum(() => true)
  const launchAll = sum(inLaunch)
  const noCountry = sum(r => r.country === '??')
  const candidates = sum(r => inLaunch(r) && kept(r, minConfidence))
  // Places with no address country are placed by their point at build time; counting all of them
  // as launch places is the upper bound, so the memory decision never understates.
  const unplaced = sum(r => r.country === '??' && kept(r, minConfidence))
  const histogram = importanceHistogram(rows, new Set([...launch, '??']), minConfidence)
  // The build's own cut-off (app/Jobs/BuildPoisJob.ts): the lowest importance that fits, ties at the boundary left out.
  const cutoff = importanceCutoff(histogram, maxDocuments)
  const shipped = documentsAtOrAbove(histogram, cutoff)
  const shippedBytes = shipped * worst
  const fits = shippedBytes <= POI_BUDGET_BYTES

  const byCountry = [...launch].sort().map((c) => {
    const all = sum(r => r.country === c)
    const open = sum(r => r.country === c && (r.status === '' || r.status === 'open'))
    const keep = sum(r => r.country === c && kept(r, minConfidence))
    return `| ${c} | ${fmt(all)} | ${fmt(open)} | ${fmt(keep)} | ${pct(keep, all)} |`
  })
  const tops = new Map<string, number>()
  for (const r of rows) {
    if (inLaunch(r) && kept(r, minConfidence))
      tops.set(r.top || '(none)', (tops.get(r.top || '(none)') ?? 0) + r.n)
  }
  const topRows = [...tops].sort((a, b) => b[1] - a[1]).map(([t, n]) => `| ${t} | ${fmt(n)} | ${pct(n, candidates)} |`)
  const confRows = [...new Set(rows.map(r => r.conf))].sort((a, b) => b - a).map((c) => {
    const n = sum(r => inLaunch(r) && r.conf === c)
    return `| ${c.toFixed(1)} to ${(c + 0.1).toFixed(1)} | ${fmt(n)} | ${pct(n, launchAll)} |`
  })
  const cutRows = CONFIDENCE_CUTOFFS.map((c) => {
    const n = sum(r => inLaunch(r) && kept(r, c))
    return `| ${c.toFixed(1)} | ${fmt(n)} | ${gb(n * worst)} | ${n * worst <= POI_BUDGET_BYTES ? 'yes' : 'no'} |`
  })
  const fitting = Math.floor(POI_BUDGET_BYTES / worst)
  const sampleRows = measured.map(m => `| ${m.label} | ${fmt(m.documents)} | ${m.readings.map(r => mb(r.activeBytes)).join(' / ')} | ${m.bytesPerDoc.toFixed(0)} | ${mb(m.overheadBytes)} | ${fmt(m.docsPerSecond)} |`)

  const text = [
    '# Benchmark: points of interest (#145)',
    '',
    `Overture release \`${release}\`, places theme (schema v2), measured ${new Date().toISOString().slice(0, 10)} with \`buddy bench:poi\` on Typesense 30.2, ${process.platform}/${process.arch} (bytes per document are an engine property and carry over to the arm64 box, as in B1).`,
    '',
    '## Decision',
    '',
    `- Marginal memory per point-of-interest document, stored as \`TypesenseStreetIndex\` stores it (indexed geopoint and public categories, Overture's category stored unindexed): **${worst.toFixed(0)} bytes** in the worst sample, ${weighted.toFixed(0)} weighted. That is **${worst.toFixed(0)} MB per million documents**.`,
    `- Budget on the production box: the page cache Tier 2 does not need, ${gb(PAGE_CACHE_BYTES)} of page cache less ${gb(TIER2_BYTES)} of Tier 2 (ADR 0001, config/cloud.ts), so **${gb(POI_BUDGET_BYTES)}**, about ${fmt(fitting)} documents at the measured rate.`,
    `- Candidates in the launch countries (open or no status, categorized, confidence at least ${minConfidence}): **${fmt(candidates)}** by address country, and up to ${fmt(unplaced)} more with no address country inside the boxes read, which the build places by their point.`,
    fits
      ? `- **Ships on the production box**: the release keeps at most the ${fmt(shipped)} most important (\`config.mapshq.poi.maxDocuments\` ${fmt(maxDocuments)}${cutoff ? `, importance at least ${fmt(cutoff)}` : ''}), at most **${gb(shippedBytes)}** of Typesense memory. Typesense's systemd limit must grow by that much when \`MAPS_POI_ENABLED\` is turned on (config/cloud.ts, \`memoryHigh\` and \`memoryMax\`); Tier 2 stays fully cached.`
      : `- **Does not fit the production box**: ${fmt(shipped)} documents need ${gb(shippedBytes)} against ${gb(POI_BUDGET_BYTES)}. Points of interest stay behind \`MAPS_POI_ENABLED\` until a larger box (the 16 GiB column of ADR 0001) serves them.`,
    `- Every candidate on the 16 GiB box: up to ${fmt(candidates + unplaced)} documents, ${gb((candidates + unplaced) * worst)}, against its ~9.6 GB of page cache.`,
    '',
    '## Places by launch country',
    '',
    `Read from the bucket inside the North America and Europe boxes: ${fmt(read)} places, ${fmt(launchAll)} with a launch country as their address country, ${fmt(noCountry)} with no address country (the build places those by their point).`,
    '',
    `| Country | Places | Open or no status | Kept at confidence ${minConfidence} | Share |`,
    '|---|---:|---:|---:|---:|',
    ...byCountry,
    '',
    `## Kept places by top-level category (confidence ${minConfidence})`,
    '',
    '| Category | Places | Share |',
    '|---|---:|---:|',
    ...topRows,
    '',
    '## Confidence (launch countries, every status)',
    '',
    '| Confidence | Places | Share |',
    '|---|---:|---:|',
    ...confRows,
    '',
    '## Cut-offs',
    '',
    `| Lowest confidence kept | Documents | Typesense memory | Within ${gb(POI_BUDGET_BYTES)} |`,
    '|---:|---:|---:|---|',
    ...cutRows,
    '',
    'The build applies the confidence cut-off first, then keeps the most important documents up to `maxDocuments` (app/Jobs/BuildPoisJob.ts). Importance here is computed from each group\'s lower confidence bound, so it is never overstated.',
    '',
    '## Samples',
    '',
    'Documents are built by `toPoiDocument` with no confidence cut-off and imported into the real collection schema (`STREET_COLLECTION_SCHEMA`). Memory is `typesense_memory_active_bytes` after 0, 25, 50, 75 and 100% of the sample; the slope is fitted over the readings after the first.',
    '',
    '| Sample | Documents | Active memory at each quarter | Marginal bytes per document | Fixed overhead | Import docs/s |',
    '|---|---:|---|---:|---:|---:|',
    ...sampleRows,
    '',
    '## Reproduce',
    '',
    '```bash',
    `./buddy bench:poi --release ${release} --count --extract --measure`,
    '```',
    '',
  ].join('\n')
  await Bun.write(path.projectPath(out), text)
  return { docs: shipped, bytes: shippedBytes, fits }
}

export default defineCommand((cli) => {
  cli
    .command('bench:poi', 'Benchmark: Overture places counts and Typesense memory per point of interest (#145)')
    .option('--release <release>', 'Overture release id', { default: '2026-11-18.0' })
    .option('--count', 'Aggregate the places theme by country, category and confidence', { default: false })
    .option('--extract', 'Build the sample documents', { default: false })
    .option('--measure', 'Import the samples into a local Typesense and measure', { default: false })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/poi.md' })
    .option('--golden-fixture', `Write ${GOLDEN_FIXTURE}: the real places behind tests/golden/poi.jsonl`, { default: false })
    .action(async (options: Options) => {
      try {
        mkdirSync(CACHE(), { recursive: true })
        if (options.goldenFixture) {
          await goldenFixture(options.release)
          if (!options.count && !options.extract && !options.measure) {
            process.exitCode = ExitCode.Success
            return
          }
        }
        if (options.count) await count(options.release)
        if (options.extract) await extract(options.release)
        if (options.measure) await measure()
        if (!existsSync(countsFile(options.release)) || !existsSync(measuredFile())) {
          log.info('Run with --count and --measure (after --extract) to write the report')
          process.exitCode = ExitCode.Success
          return
        }
        const result = await report(options.release, options.out)
        log.success(`Wrote ${options.out}: ${result.docs.toLocaleString()} documents, ${(result.bytes / 1e9).toFixed(2)} GB, ${result.fits ? 'fits' : 'does not fit'}`)
        process.exitCode = ExitCode.Success
      }
      catch (error) {
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
