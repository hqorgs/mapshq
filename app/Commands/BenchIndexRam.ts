// `buddy bench:index-ram`: benchmark B1 (#5). Typesense resident memory per
// Tier 1 street document, measured on real samples, extrapolated to B0.
import type { Subprocess } from 'bun'
import process from 'node:process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { defineCommand, log } from '@stacksjs/cli'
import { path } from '@stacksjs/path'
import { ExitCode } from '@stacksjs/types'
import type { Reading, Variant } from '../Data/bench/indexRam'
import { addressDocsSql, addressSchema, B0_STREET_DOCUMENTS, SAMPLES, slope, streetDocsSql, streetsSchema, VARIANTS, verdict } from '../Data/bench/indexRam'
import { geoCell } from '../Search/TypesenseStreetIndex'

interface Options { release: string, extract: boolean, measure: boolean, out: string, departement: string }

const CACHE = (): string => path.projectPath('storage/framework/cache/bench')
const PORT = 8118
const KEY = 'bench-local-key'

async function duckdb(sql: string): Promise<void> {
  const tmp = path.projectPath('storage/framework/cache/duckdb')
  const proc = Bun.spawn([path.projectPath('pantry/.bin/duckdb'), '-c', `INSTALL httpfs; LOAD httpfs; INSTALL json; LOAD json; SET s3_region='us-west-2'; SET preserve_insertion_order=false; SET temp_directory='${tmp}'; ${sql}`], { stdout: 'pipe', stderr: 'pipe' })
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`duckdb exited ${code}: ${err.trim()}`)
}

async function extract(options: Options): Promise<void> {
  mkdirSync(CACHE(), { recursive: true })
  for (const sample of SAMPLES) {
    const file = `${CACHE()}/${sample.id}.jsonl`
    if (existsSync(file)) { log.info(`${sample.id}: already extracted`); continue }
    log.info(`${sample.id}: extracting street documents...`)
    await duckdb(`COPY (${streetDocsSql(options.release, sample)}) TO '${file}' (FORMAT json);`)
  }
  const control = `${CACHE()}/control-${options.departement}.jsonl`
  if (!existsSync(control)) {
    log.info(`control: extracting per-address documents for département ${options.departement}...`)
    await duckdb(`COPY (${addressDocsSql(options.release, options.departement)}) TO '${control}' (FORMAT json);`)
  }
}

class Engine {
  private proc?: Subprocess
  private dir = `${CACHE()}/typesense-data`
  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true })
    mkdirSync(this.dir, { recursive: true })
    this.proc = Bun.spawn([path.projectPath('pantry/.bin/typesense-server'), `--data-dir=${this.dir}`, `--api-key=${KEY}`, `--api-port=${PORT}`, `--peering-port=${PORT + 1}`, '--enable-cors=false'], { stdout: 'ignore', stderr: 'ignore' })
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) return }
      catch {}
      await Bun.sleep(500)
    }
    throw new Error('Typesense did not become healthy')
  }

  async stop(): Promise<void> {
    this.proc?.kill()
    await this.proc?.exited
    rmSync(this.dir, { recursive: true, force: true })
  }

  async call(method: string, url: string, body?: string): Promise<Response> {
    const res = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, body, headers: { 'X-TYPESENSE-API-KEY': KEY, 'Content-Type': 'application/json' } })
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`)
    return res
  }

  async activeBytes(): Promise<number> {
    await Bun.sleep(3000)
    const m = await (await this.call('GET', '/metrics.json')).json() as Record<string, string>
    return Number(m.typesense_memory_active_bytes)
  }
}

async function countLines(file: string): Promise<number> {
  let n = 0
  for await (const chunk of Bun.file(file).stream()) for (const b of chunk) if (b === 10) n++
  return n
}

/** Imports `file` into `collection` in quarters, reading memory before and after each. */
async function measure(engine: Engine, file: string, schema: Record<string, unknown>): Promise<{ readings: Reading[], docsPerSecond: number }> {
  const fields = new Set((schema.fields as Array<{ name: string }>).map(f => f.name).concat('id'))
  await engine.call('POST', '/collections', JSON.stringify(schema))
  const total = await countLines(file)
  const marks = [0.25, 0.5, 0.75, 1].map(f => Math.round(total * f))
  const readings: Reading[] = [{ documents: 0, activeBytes: await engine.activeBytes() }]
  let batch: string[] = []
  let done = 0
  let importMs = 0
  const flush = async (): Promise<void> => {
    if (!batch.length) return
    const t = performance.now()
    const res = await engine.call('POST', `/collections/${schema.name}/documents/import?action=create`, batch.join('\n'))
    importMs += performance.now() - t
    const failed = (await res.text()).split('\n').filter(l => !l.includes('"success":true'))
    if (failed.length) throw new Error(`import failed for ${failed.length} documents, first: ${failed[0]}`)
    batch = []
  }
  let rest = ''
  const decoder = new TextDecoder()
  for await (const chunk of Bun.file(file).stream()) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const doc = JSON.parse(line) as Record<string, unknown>
      if (fields.has('cell') && Array.isArray(doc.location) && doc.location.length === 2) {
        const lat = Number(doc.location[0])
        const lng = Number(doc.location[1])
        doc.cell = geoCell(lat, lng)
        doc.lat = lat
        doc.lng = lng
      }
      batch.push(JSON.stringify(Object.fromEntries(Object.entries(doc).filter(([k, v]) => fields.has(k) && v !== null))))
      done++
      if (batch.length >= 10_000) await flush()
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

const mb = (b: number): string => `${(b / 1e6).toFixed(0)} MB`

export default defineCommand((cli) => {
  cli
    .command('bench:index-ram', 'Benchmark B1: Typesense memory per Tier 1 street document')
    .option('--release <release>', 'Overture release id', { default: '2026-11-18.0' })
    .option('--extract', 'Build the sample documents from Overture', { default: false })
    .option('--measure', 'Import into a local Typesense and measure', { default: false })
    .option('--departement <code>', 'French département for the per-address control run', { default: '69' })
    .option('--out <file>', 'Report path', { default: 'docs/benchmarks/b1.md' })
    .action(async (options: Options) => {
      const engine = new Engine()
      try {
        if (options.extract) await extract(options)
        if (!options.measure) {
          process.exitCode = ExitCode.Success
          return
        }

        const rows: string[] = []
        const fits: Array<{ id: string, docs: number, bytesPerDoc: number, overhead: number }> = []
        let throughput = 0
        for (const sample of SAMPLES) {
          log.info(`${sample.id}: measuring the full schema`)
          await engine.start()
          const { readings, docsPerSecond } = await measure(engine, `${CACHE()}/${sample.id}.jsonl`, streetsSchema('streets'))
          await engine.stop()
          const fit = slope(readings)
          throughput = Math.max(throughput, docsPerSecond)
          fits.push({ id: sample.id, docs: readings.at(-1)!.documents, bytesPerDoc: fit.bytesPerDoc, overhead: fit.interceptBytes })
          rows.push(`| ${sample.label} | ${readings.at(-1)!.documents.toLocaleString('en-US')} | ${readings.map(r => mb(r.activeBytes)).join(' / ')} | ${fit.bytesPerDoc.toFixed(0)} | ${mb(fit.interceptBytes)} | ${Math.round(docsPerSecond).toLocaleString('en-US')} |`)
        }

        const variantRows: string[] = []
        for (const variant of VARIANTS.filter(v => v !== 'full') as Variant[]) {
          log.info(`fr: measuring variant ${variant}`)
          await engine.start()
          const { readings } = await measure(engine, `${CACHE()}/fr.jsonl`, streetsSchema('streets', variant))
          await engine.stop()
          variantRows.push(`| ${variant} | ${slope(readings).bytesPerDoc.toFixed(0)} |`)
        }

        log.info('control: one document per address')
        await engine.start()
        const control = await measure(engine, `${CACHE()}/control-${options.departement}.jsonl`, addressSchema('addresses'))
        await engine.stop()
        const controlFit = slope(control.readings)

        const weighted = fits.reduce((s, f) => s + f.bytesPerDoc * f.docs, 0) / fits.reduce((s, f) => s + f.docs, 0)
        const worst = Math.max(...fits.map(f => f.bytesPerDoc))
        const overhead = Math.max(...fits.map(f => f.overhead))
        const total = worst * B0_STREET_DOCUMENTS + overhead
        const v = verdict(total)
        const report = [
          '# Benchmark B1: Typesense memory per street document',
          '',
          `Overture release \`${options.release}\`, measured ${new Date().toISOString().slice(0, 10)} with \`buddy bench:index-ram\` (#5) on Typesense 30.2, ${process.platform}/${process.arch} (local machine; bytes per document are an engine property and carry over to the EC2 arm64 box).`,
          '',
          '## Verdict',
          '',
          `- Marginal bytes per street document: **${weighted.toFixed(0)}** weighted average, **${worst.toFixed(0)}** worst sample. Fixed first-import overhead: ${mb(overhead)}.`,
          `- Extrapolated Tier 1 memory at the B0 upper bound (${B0_STREET_DOCUMENTS.toLocaleString('en-US')} documents at the worst sample's rate, plus the overhead): **${(total / 1e9).toFixed(2)} GB**.`,
          `- Gate (#3): ${v === 'pass' ? '**PASS** (at most 7.5 GB)' : v === 'levers' ? '**LEVERS NEEDED** (7.5 to 10 GB)' : '**FAIL** (above 10 GB): reopen the engine choice'}.`,
          control.readings.at(-1)!.documents >= 1_000_000
            ? `- Control, one document per address: **${controlFit.bytesPerDoc.toFixed(0)} bytes** per address document; for the 324M NA + EU addresses that would be about **${(controlFit.bytesPerDoc * 324e6 / 1e9).toFixed(0)} GB**.\n`
            : `- Control, one document per address: ${controlFit.bytesPerDoc.toFixed(0)} bytes per document, **not conclusive**: ${control.readings.at(-1)!.documents.toLocaleString('en-US')} documents is below the size where marginal cost rises above allocator granularity (see the samples note).\n`,
          `- Best import throughput: ${Math.round(throughput).toLocaleString('en-US')} documents per second (input to #7 and #41).`,
          '',
          '## Samples (full schema)',
          '',
          'Memory is `typesense_memory_active_bytes` from `/metrics.json`, read after 0, 25, 50, 75 and 100% of the sample. The slope is fitted over the readings after the first quarter: the first import allocates a fixed block that is not per-document cost, reported as overhead.',
          '',
          'Samples under about a million documents plateau after the first quarter (memory is allocated in large blocks), so their slope understates the cost; the verdict uses the worst sample, and the largest sample is the most reliable.',
          '',
          '| Sample | Documents | Active memory at each quarter | Marginal bytes per document | Fixed overhead | Import docs/s |',
          '|---|---:|---|---:|---:|---:|',
          ...rows,
          '',
          '## Schema variants (France)',
          '',
          '| Variant | Bytes per document |',
          '|---|---:|',
          ...variantRows,
          '',
          `## Control run (département ${options.departement}, one document per address)`,
          '',
          `${control.readings.at(-1)!.documents.toLocaleString('en-US')} documents, ${controlFit.bytesPerDoc.toFixed(0)} bytes per document.`,
          '',
          'The street documents use the B0 provisional fold, with split compounds standing in for `name_alt`. The real normalizer (#31) may change token counts slightly; rerun before #45 freezes the schema.',
          '',
        ].join('\n')
        await Bun.write(path.projectPath(options.out), report)
        log.success(`Wrote ${options.out}: ${(total / 1e9).toFixed(2)} GB, ${v}`)
        { process.exitCode = ExitCode.Success; return }
      }
      catch (error) {
        await engine.stop().catch(() => {})
        log.error(error instanceof Error ? error.message : String(error))
        process.exitCode = ExitCode.FatalError
      }
    })
})
