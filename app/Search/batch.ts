/**
 * Asynchronous batch geocoding (#142, #143, ADR 0004): `POST /v1/batch`,
 * `GET /v1/batch/{id}`, `GET /v1/batch/{id}/results`, `DELETE /v1/batch/{id}`.
 *
 * Up to 100,000 rows as JSON (`rows` of free-form strings, `{ q }`, or
 * structured `{ line, city, postalCode, region?, country? }` objects) or
 * `text/csv`. A job has a `mode` (#142):
 * - `search` (the default): each row runs through the live search pipeline,
 *   like `/v1/search`, and its result is a `GeocodingResult`.
 * - `verify`: each row is a structured address (`line`, `city`, `postalCode`)
 *   checked like `POST /v1/verify`, and its result is a `VerifiedAddress`.
 *   The key needs the `verify` scope as well as `batch`.
 *
 * Each row gets one NDJSON result line, in the shape `ts-maps`'s
 * `MapsHQBatchGeocoder` reads:
 * `{ row, status: 'matched' | 'unmatched' | 'failed', result, reason?, input }`.
 *
 * Durable and bounded:
 * - The rows go to an input file before the job is queued
 *   (app/Jobs/GeocodeBatchJob.ts), and results are appended to the result
 *   file chunk by chunk, so no process holds a whole batch, and a worker that
 *   dies resumes from the last complete line rather than starting again.
 * - Every row is admitted against the team's allowance before the job is
 *   accepted, all or none (app/Middleware/MeterUsage.ts). A job that fails for
 *   good, or is cancelled while it runs, gives back the rows it never ran.
 * - A team has at most `batch.maxActivePerTeam` jobs queued or running.
 * - Cancelling is a row in the database the worker reads between chunks, so
 *   it reaches a worker in any process.
 *
 * Completion and failure are the `batch:completed` and `batch:failed` events,
 * which app/Listeners/Webhooks/ sends to the team's signed webhook endpoints as
 * `batch.completed` and `batch.failed`, never to an address given with the
 * request, and app/Listeners/Batch/ emails to the member who created the
 * submitting key (#143). A job's `notify` turns either off; it defaults to its
 * project's settings.
 */

import type { Admission } from '@stacksjs/hq/meter'
import type { GeoParams } from './params'
import type { MapsHqResult } from './types'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { dispatchAsync } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { path } from '@stacksjs/path'
import { refundDaily, releaseUnit } from '../Billing/meter'
import { ApiError } from '../Support/ApiError'
import { suggestConfig, suggestDeps } from './runtime'
import { filterPermanentResults, filterPermanentVerification, storableSources } from './permanent'
import { suggest } from './suggest'
import { verifyAddress } from './verify'

export type BatchJobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

/** What a job does with each row (#142): geocode it like `/v1/search`, or check it like `POST /v1/verify`. */
export type BatchMode = 'search' | 'verify'
export const BATCH_MODES: readonly BatchMode[] = ['search', 'verify']

/** A stored mode read back: a job from before modes existed searched. */
export function batchModeOf(job: Pick<BatchJobRecord, 'mode'>): BatchMode {
  return job.mode === 'verify' ? 'verify' : 'search'
}

/** The `mode` a submit asked for; `search` when absent. Anything else is refused. */
export function parseBatchMode(raw: unknown): BatchMode {
  if (raw === undefined || raw === null || raw === '')
    return 'search'
  if (typeof raw === 'string' && (BATCH_MODES as readonly string[]).includes(raw))
    return raw as BatchMode
  throw new ApiError('invalid_parameter', `mode must be one of ${BATCH_MODES.join(', ')}`, { param: 'mode' })
}

/**
 * Verifying needs a structured address: every row of a `verify` job must
 * have `line`, `city` and `postalCode`, as `POST /v1/verify` does. Refused
 * before anything is stored or counted, naming the first row that lacks one.
 */
export function assertVerifiableRows(rows: readonly BatchInputRow[]): void {
  rows.forEach((row, index) => {
    const missing = (['line', 'city', 'postalCode'] as const).filter(name => !row[name])
    if (missing.length)
      throw new ApiError('unprocessable', `rows[${index}] needs ${missing.join(', ')} to be verified (mode "verify" takes structured addresses)`, { param: 'rows' })
  })
}

export interface BatchInputRow {
  q?: string
  line?: string
  city?: string
  postalCode?: string
  region?: string
  country?: string
}

/** A `geocode_batches` row (app/Models/GeocodeBatch.ts). */
export interface BatchJobRecord {
  id: number
  public_id: string
  team_id: number
  project_id: number
  api_key_id: number
  status: BatchJobState
  /** Null on a job stored before modes existed: it searched. */
  mode: BatchMode | null
  /** SQLite answers 0 or 1, Postgres a boolean (#144). */
  permanent?: boolean | number | null
  rows: number
  processed: number
  matched: number
  countries: string | null
  language: string | null
  input_path: string
  result_path: string
  admission: string | null
  billed_day: string | null
  refunded: number
  error: string | null
  started_at: string | null
  finished_at: string | null
  /** SQLite answers 0 or 1, Postgres a boolean (#143). */
  notify_email: boolean | number | null
  notify_webhook: boolean | number | null
  webhook_message_id: string | null
  created_at: string
  updated_at: string | null
}

/** What a job tells the team when it ends (#143). */
export interface BatchNotify {
  email: boolean
  webhook: boolean
}

/** A stored flag read back: unset means on, the default. */
const flagOf = (value: unknown): boolean => value === null || value === undefined || value === true || Number(value) === 1

/** What a stored job was told to send when it ends. */
export function batchNotifyOf(job: Pick<BatchJobRecord, 'notify_email' | 'notify_webhook'>): BatchNotify {
  return { email: flagOf(job.notify_email), webhook: flagOf(job.notify_webhook) }
}

/**
 * Remember the message id a job's end went out under, so the dashboard can
 * list those deliveries beside the job (#143). Nothing to remember when the
 * team has no endpoint for the event.
 */
export async function recordBatchWebhook(publicId: string, deliveries: ReadonlyArray<{ messageId: string }>): Promise<void> {
  const messageId = deliveries[0]?.messageId
  if (!messageId)
    return
  await db.updateTable('geocode_batches').set({ webhook_message_id: messageId, updated_at: now() } as never).where('public_id', '=', publicId).execute()
}

/** When a job's files are deleted: `privacy.retention.batchFilesDays` after it was submitted. */
export function batchExpiresAt(createdAt: string): string {
  const days = Number(config.mapshq.privacy.retention.batchFilesDays || 7)
  return new Date(new Date(createdAt).getTime() + days * 86_400_000).toISOString()
}

/** A project's defaults for its jobs' `notify`: both on unless turned off in the project's settings. */
export async function projectBatchNotify(projectId: number): Promise<BatchNotify> {
  const row = await db.selectFrom('projects').select(['batch_email', 'batch_webhook']).where('id', '=', projectId).executeTakeFirst() as { batch_email: unknown, batch_webhook: unknown } | undefined
  return { email: flagOf(row?.batch_email), webhook: flagOf(row?.batch_webhook) }
}

/**
 * The `notify` a submit asked for, over the project's defaults: an object
 * with optional boolean `email` and `webhook`. Anything else is refused.
 */
export function parseBatchNotify(raw: unknown, defaults: BatchNotify): BatchNotify {
  if (raw === undefined || raw === null)
    return defaults
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new ApiError('invalid_parameter', 'notify must be an object like { "email": false, "webhook": true }', { param: 'notify' })
  const out = { ...defaults }
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (name !== 'email' && name !== 'webhook')
      throw new ApiError('invalid_parameter', `notify has no option ${JSON.stringify(name).slice(0, 40)}; it takes email and webhook`, { param: 'notify' })
    if (typeof value !== 'boolean')
      throw new ApiError('invalid_parameter', `notify.${name} must be true or false`, { param: `notify.${name}` })
    out[name] = value
  }
  return out
}

export interface BatchJobView {
  id: string
  mode: BatchMode
  status: BatchJobState
  rows: number
  processed: number
  result_url: string | null
}

/** Who a batch is billed to, and the admission that took its rows (absent for an unbilled key). */
export interface BatchBilling {
  apiKeyId: number
  admission?: Pick<Admission, 'meter' | 'accept' | 'counted'> | null
  /** `YYYY-MM-DD`, UTC, the day the rows are recorded in the daily breakdown. */
  billedDay?: string
}

const BATCH_ID_RE = /^batch_[a-f0-9]{32}$/
const ROW_FIELDS = ['q', 'line', 'city', 'postalCode', 'region', 'country'] as const
const ACTIVE: BatchJobState[] = ['queued', 'running']

/** The longest value a row field may have: the same as `q` on `/v1/suggest`. */
export function batchFieldMax(): number {
  return Number(config.mapshq.suggest.maxLength || 200)
}

export function batchMaxRows(): number {
  return Number(config.mapshq.batch.maxRows || 100_000)
}

function batchDir(): string {
  const dir = String(config.mapshq.batch.dir || 'storage/maps/batches')
  const resolved = dir.startsWith('/') ? dir : path.projectPath(dir)
  mkdirSync(resolved, { recursive: true })
  return resolved
}

const now = (): string => new Date().toISOString()
const changed = (result: unknown): number => Number((result as { numUpdatedRows?: bigint | number } | undefined)?.numUpdatedRows ?? 0)

/** The public API shape of a job. */
export function presentBatchJob(row: Pick<BatchJobRecord, 'public_id' | 'mode' | 'status' | 'rows' | 'processed'>): BatchJobView {
  return {
    id: row.public_id,
    mode: batchModeOf(row),
    status: row.status,
    rows: Number(row.rows),
    processed: Number(row.processed),
    result_url: row.status === 'completed' ? `/v1/batch/${row.public_id}/results` : null,
  }
}

/** Normalize one raw batch row (JSON or a CSV record) into a clean `BatchInputRow`. */
export function normalizeBatchRow(raw: unknown, index: number): BatchInputRow {
  const max = batchFieldMax()
  const field = (name: string, value: unknown): string | undefined => {
    if (value === undefined || value === null)
      return undefined
    if (typeof value !== 'string' && typeof value !== 'number')
      throw new ApiError('unprocessable', `rows[${index}].${name} must be a string`, { param: 'rows' })
    const text = String(value).trim()
    if (text.length > max)
      throw new ApiError('unprocessable', `rows[${index}].${name} must be at most ${max} characters`, { param: 'rows' })
    return text || undefined
  }
  if (typeof raw === 'string') {
    const q = field('q', raw)
    if (!q)
      throw new ApiError('unprocessable', `rows[${index}] must not be empty`, { param: 'rows' })
    return { q }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new ApiError('unprocessable', `rows[${index}] must be a string or address object`, { param: 'rows' })
  const obj = raw as Record<string, unknown>
  const first = (...names: string[]): string | undefined => {
    for (const name of names) {
      const value = field(name, obj[name])
      if (value)
        return value
    }
    return undefined
  }
  const row: BatchInputRow = {
    q: first('q', 'query', 'address'),
    line: first('line'),
    city: first('city'),
    postalCode: first('postalCode', 'postal_code', 'postcode'),
    region: first('region', 'state'),
    country: first('country'),
  }
  if (!row.q && !row.line)
    throw new ApiError('unprocessable', `rows[${index}] must include "q" or "line"`, { param: 'rows' })
  if (row.country && !/^[a-z]{2}$/i.test(row.country))
    throw new ApiError('unprocessable', `rows[${index}].country must be an ISO 3166-1 alpha-2 code`, { param: 'rows' })
  return Object.fromEntries(ROW_FIELDS.filter(name => row[name]).map(name => [name, row[name]])) as BatchInputRow
}

/** Parse RFC 4180 CSV with a header row into batch input rows. */
export function parseBatchCsv(text: string): BatchInputRow[] {
  const maxRows = batchMaxRows()
  const records: string[][] = []
  let field = ''
  let current: string[] = []
  let inQuotes = false
  const endRecord = (): void => {
    current.push(field)
    field = ''
    if (current.some(cell => cell.trim() !== '')) {
      // The header plus maxRows rows; refuse before parsing the rest.
      if (records.length > maxRows)
        throw new ApiError('unprocessable', `Batch cannot exceed ${maxRows} rows`, { param: 'rows' })
      records.push(current)
    }
    current = []
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      }
      else if (ch === '"') {
        inQuotes = false
      }
      else {
        field += ch
      }
    }
    else if (ch === '"') {
      inQuotes = true
    }
    else if (ch === ',') {
      current.push(field)
      field = ''
    }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n')
        i++
      endRecord()
    }
    else {
      field += ch
    }
  }
  if (inQuotes)
    throw new ApiError('unprocessable', 'CSV input ends inside a quoted field', { param: 'rows' })
  endRecord()

  if (records.length < 2)
    throw new ApiError('unprocessable', 'CSV input needs a header row and at least one address row', { param: 'rows' })
  const header = records[0]!.map(h => h.trim())
  const out: BatchInputRow[] = []
  for (let i = 1; i < records.length; i++) {
    const cells = records[i]!
    const record: Record<string, string> = {}
    header.forEach((column, idx) => {
      const value = (cells[idx] ?? '').trim()
      if (value)
        record[column] = value
    })
    out.push(normalizeBatchRow(record, i - 1))
  }
  return out
}

function queryForRow(row: BatchInputRow): { q: string, countries?: string[] } {
  const q = row.q ?? [row.line, row.city, row.region, row.postalCode].filter(Boolean).join(', ')
  return { q, ...(row.country ? { countries: [row.country.toUpperCase()] } : {}) }
}

type Deps = Awaited<ReturnType<typeof suggestDeps>>
type Cfg = ReturnType<typeof suggestConfig>

/** A `search` row: the best result the search pipeline finds, as `/v1/search` would. A row's `country` beats the job's `countries`. */
async function searchRow(input: BatchInputRow, countries: string[] | undefined, language: string | null, deps: Deps, cfg: Cfg): Promise<MapsHqResult | null> {
  const { q, countries: rowCountries } = queryForRow(input)
  const scope = rowCountries ?? countries
  const params: GeoParams = {
    limit: 1,
    ...(scope ? { countries: scope } : {}),
    ...(language ? { language } : {}),
  }
  const outcome = await suggest({ q, params, complete: true }, deps, cfg)
  return outcome.body.results[0] ?? null
}

/** A `verify` row: the `VerifiedAddress` `POST /v1/verify` would answer, or null when nothing agrees with it. */
async function verifyRow(input: BatchInputRow, countries: string[] | undefined, language: string | null, deps: Deps, cfg: Cfg) {
  // Checked on submit; a row written before that check would otherwise verify an empty field.
  if (!input.line || !input.city || !input.postalCode)
    throw new Error('the row needs line, city and postalCode to be verified')
  const outcome = await verifyAddress({
    line: input.line,
    city: input.city,
    postalCode: input.postalCode,
    ...(input.region ? { region: input.region } : {}),
    ...(input.country ? { country: input.country } : countries ? { countries } : {}),
    ...(language ? { language } : {}),
  }, deps, cfg)
  return outcome.result
}

/** Jobs a team has queued or running. */
export async function activeBatchCount(teamId: number): Promise<number> {
  const rows = await db.selectFrom('geocode_batches')
    .where('team_id', '=', teamId)
    .where('status', 'in', ACTIVE)
    .select(['id'])
    .execute() as Array<{ id: number }>
  return rows.length
}

/**
 * Store a batch and queue it. The rows are written to the job's input file
 * first; the job (app/Jobs/GeocodeBatchJob.ts) reads them from there. When
 * queueing fails nothing is left behind, and the error reaches the request,
 * whose admission is then given back by the meter.
 */
export async function createBatchJob(input: {
  teamId: number
  projectId: number
  rows: BatchInputRow[]
  /** `search` when absent. */
  mode?: BatchMode
  /** Whether results are storable under the permanent geocoding tier (#144). */
  permanent?: boolean
  countries?: string[]
  language?: string
  billing: BatchBilling
  /** What to send when the job ends; the project's defaults when absent. */
  notify?: BatchNotify
}): Promise<BatchJobView> {
  const maxRows = batchMaxRows()
  if (input.rows.length < 1 || input.rows.length > maxRows)
    throw new ApiError('unprocessable', `Batch must contain between 1 and ${maxRows} rows`, { param: 'rows' })
  const mode = input.mode ?? 'search'
  if (mode === 'verify')
    assertVerifiableRows(input.rows)

  const publicId = `batch_${randomUUID().replace(/-/g, '')}`
  const dir = batchDir()
  const files = { input_path: join(dir, `${publicId}.input.ndjson`), result_path: join(dir, `${publicId}.ndjson`) }
  writeFileSync(files.input_path, `${input.rows.map(row => JSON.stringify(row)).join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
  writeFileSync(files.result_path, '', { encoding: 'utf8', mode: 0o600 })

  const stamp = now()
  const admission = input.billing.admission
  const notify = input.notify ?? await projectBatchNotify(input.projectId)
  try {
    await db.insertInto('geocode_batches').values({
      public_id: publicId,
      team_id: input.teamId,
      project_id: input.projectId,
      api_key_id: input.billing.apiKeyId,
      status: 'queued',
      mode,
      permanent: Boolean(input.permanent),
      rows: input.rows.length,
      processed: 0,
      matched: 0,
      countries: input.countries?.length ? JSON.stringify(input.countries) : null,
      language: input.language ?? null,
      ...files,
      admission: admission?.accept && admission.counted ? JSON.stringify({ meter: admission.meter, counted: admission.counted }) : null,
      billed_day: input.billing.billedDay ?? null,
      refunded: 0,
      notify_email: notify.email,
      notify_webhook: notify.webhook,
      created_at: stamp,
      updated_at: stamp,
    } as never).execute()

    const { default: GeocodeBatchJob } = await import('../Jobs/GeocodeBatchJob')
    await GeocodeBatchJob.dispatch({ batchId: publicId })
  }
  catch (error) {
    try {
      await db.deleteFrom('geocode_batches').where('public_id', '=', publicId).execute()
    }
    catch (cleanup) {
      log.error(`[batch] could not remove ${publicId} after it failed to queue: ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`)
    }
    removeFiles(files)
    throw error
  }

  return { id: publicId, mode, status: 'queued', rows: input.rows.length, processed: 0, result_url: null }
}

async function findBatch(publicId: string): Promise<BatchJobRecord | undefined> {
  return await db.selectFrom('geocode_batches').where('public_id', '=', publicId).selectAll().executeTakeFirst() as BatchJobRecord | undefined
}

/** A job owned by `teamId`, or 404: another team's job is not confirmed to exist. */
export async function getBatchJob(publicId: string, teamId: number): Promise<BatchJobRecord> {
  const job = BATCH_ID_RE.test(publicId) ? await findBatch(publicId) : undefined
  if (!job || Number(job.team_id) !== teamId)
    throw new ApiError('not_found', `Batch job ${publicId} not found`)
  return job
}

function removeFiles(job: Pick<BatchJobRecord, 'input_path' | 'result_path'>): void {
  for (const file of [job.input_path, job.result_path]) {
    if (file && existsSync(file))
      rmSync(file, { force: true })
  }
}

/**
 * Give back the rows of a job that will never run (`rows - processed`), to the
 * team's monthly allowance and to the key's daily breakdown. Claimed with one
 * conditional update, so two processes (a failing worker and a cancel) cannot
 * both give the same rows back.
 */
async function refundUnprocessed(job: BatchJobRecord, processed: number): Promise<number> {
  const owed = Math.max(0, Number(job.rows) - processed - Number(job.refunded))
  if (owed === 0 || !job.admission)
    return 0
  const claimed = await db.updateTable('geocode_batches')
    .set({ refunded: Number(job.refunded) + owed, updated_at: now() } as never)
    .where('id', '=', job.id)
    .where('refunded', '=', Number(job.refunded))
    .executeTakeFirst()
  if (changed(claimed) !== 1)
    return 0
  try {
    const stored = JSON.parse(job.admission) as { meter: string, counted: NonNullable<Admission['counted']> }
    releaseUnit({ meter: stored.meter, accept: true, counted: stored.counted }, owed)
    const dailyMeter = job.permanent === true || Number(job.permanent) === 1 ? 'geocode_permanent' : 'batch_rows'
    if (job.billed_day)
      await refundDaily({ teamId: Number(job.team_id), projectId: Number(job.project_id), keyId: Number(job.api_key_id) }, dailyMeter, job.billed_day, owed)
  }
  catch (error) {
    log.error(`[batch] refund of ${owed} row(s) for ${job.public_id} failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  return owed
}

/**
 * Cancel a job owned by `teamId` and delete it with its files. Rows it had not
 * run yet go back to the allowance. A worker running it stops at its next
 * chunk, when it finds the job gone.
 */
export async function cancelBatchJob(publicId: string, teamId: number): Promise<void> {
  const job = await getBatchJob(publicId, teamId)
  if (ACTIVE.includes(job.status)) {
    await db.updateTable('geocode_batches').set({ status: 'cancelled', updated_at: now() } as never).where('id', '=', job.id).execute()
    const latest = await findBatch(publicId)
    if (latest)
      await refundUnprocessed(latest, Number(latest.processed))
  }
  await db.deleteFrom('geocode_batches').where('id', '=', job.id).execute()
  removeFiles(job)
}

/**
 * The number of complete result lines already in `file`, cutting off a
 * partial last line a crash left behind: where a resumed job starts.
 */
export function completeResultLines(file: string): number {
  if (!existsSync(file))
    return 0
  const size = statSync(file).size
  if (size === 0)
    return 0
  const fd = openSync(file, 'r')
  let lines = 0
  let lastNewline = -1
  try {
    const buffer = Buffer.alloc(64 * 1024)
    for (let offset = 0; offset < size;) {
      const read = readSync(fd, buffer, 0, buffer.length, offset)
      if (read <= 0)
        break
      for (let i = 0; i < read; i++) {
        if (buffer[i] === 0x0A) {
          lines++
          lastNewline = offset + i
        }
      }
      offset += read
    }
  }
  finally {
    closeSync(fd)
  }
  if (lastNewline + 1 < size)
    truncateSync(file, lastNewline + 1)
  return lines
}

function lines(file: string): AsyncIterable<string> {
  return createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Number.POSITIVE_INFINITY })
}

async function* inputRows(file: string, skip: number): AsyncGenerator<BatchInputRow> {
  let index = 0
  for await (const line of lines(file)) {
    if (!line)
      continue
    if (index++ < skip)
      continue
    yield JSON.parse(line) as BatchInputRow
  }
}

/** Matched result lines already written, for a job resumed part way. */
async function countMatched(file: string): Promise<number> {
  let matched = 0
  for await (const line of lines(file)) {
    if (line.includes('"status":"matched"'))
      matched++
  }
  return matched
}

/**
 * Run (or resume) a batch: app/Jobs/GeocodeBatchJob.ts. Picks up after the
 * last complete result line, appends a chunk of result lines at a time, and
 * records progress after each chunk. Stops quietly when the job was
 * cancelled or deleted. Throws on a failure the queue should retry; the job's
 * last attempt hands the error to `failBatchJob`.
 */
export async function runBatchJob(publicId: string): Promise<void> {
  const job = await findBatch(publicId)
  if (!job || !ACTIVE.includes(job.status))
    return
  if (!existsSync(job.input_path))
    throw new Error(`[batch] the input file of ${publicId} is missing`)

  const chunkSize = Math.max(1, Number(config.mapshq.batch.chunkSize || 50))
  let processed = Math.min(completeResultLines(job.result_path), Number(job.rows))
  let matched = processed > 0 ? await countMatched(job.result_path) : 0
  const started = await db.updateTable('geocode_batches')
    .set({ status: 'running', processed, matched, started_at: job.started_at ?? now(), updated_at: now() } as never)
    .where('id', '=', job.id)
    .where('status', 'in', ACTIVE)
    .executeTakeFirst()
  if (changed(started) !== 1)
    return

  const deps = await suggestDeps()
  const cfg = suggestConfig()
  const countries = job.countries ? JSON.parse(job.countries) as string[] : undefined
  let chunk: string[] = []

  // Writes the chunk and the progress. A job cancelled or deleted meanwhile updates nothing: stop.
  const flush = async (): Promise<boolean> => {
    if (chunk.length > 0) {
      await appendFile(job.result_path, `${chunk.join('\n')}\n`, 'utf8')
      chunk = []
    }
    const updated = await db.updateTable('geocode_batches')
      .set({ processed, matched, updated_at: now() } as never)
      .where('id', '=', job.id)
      .where('status', '=', 'running')
      .executeTakeFirst()
    return changed(updated) === 1
  }

  const mode = batchModeOf(job)
  const permanent = job.permanent === true || Number(job.permanent) === 1
  const storable = permanent ? await storableSources() : null
  for await (const input of inputRows(job.input_path, processed)) {
    try {
      let best = mode === 'verify'
        ? await verifyRow(input, countries, job.language, deps, cfg)
        : await searchRow(input, countries, job.language, deps, cfg)
      if (permanent && storable && best) {
        if (mode === 'verify')
          best = filterPermanentVerification(best as Parameters<typeof filterPermanentVerification>[0], storable, deps.attribution).result
        else
          best = filterPermanentResults([best as MapsHqResult], storable, deps.attribution).results[0] ?? null
      }
      if (best)
        matched++
      chunk.push(JSON.stringify({ row: processed, status: best ? 'matched' : 'unmatched', ...(permanent ? { storage: 'permanent' } : {}), result: best, input }))
    }
    catch (error) {
      chunk.push(JSON.stringify({ row: processed, status: 'failed', result: null, reason: error instanceof Error ? error.message : 'row failed', input }))
    }
    processed++
    if (chunk.length >= chunkSize && !await flush())
      return
  }
  if (!await flush())
    return

  if (processed !== Number(job.rows))
    throw new Error(`[batch] ${publicId} read ${processed} of its ${job.rows} rows from the input file`)

  const finishedAt = now()
  const done = await db.updateTable('geocode_batches')
    .set({ status: 'completed', processed, matched, finished_at: finishedAt, updated_at: finishedAt } as never)
    .where('id', '=', job.id)
    .where('status', '=', 'running')
    .executeTakeFirst()
  if (changed(done) !== 1)
    return
  if (existsSync(job.input_path))
    rmSync(job.input_path, { force: true })

  await dispatchAsync('batch:completed', {
    teamId: Number(job.team_id),
    projectId: Number(job.project_id),
    apiKeyId: Number(job.api_key_id),
    id: publicId,
    mode,
    rows: Number(job.rows),
    processed,
    matched,
    resultUrl: `/v1/batch/${publicId}/results`,
    createdAt: new Date(job.created_at).toISOString(),
    finishedAt,
    expiresAt: batchExpiresAt(job.created_at),
    notify: batchNotifyOf(job),
  })
}

/**
 * A job that will not finish: mark it failed, give back the rows it never
 * ran, and tell the team's endpoints (`batch.failed`). The rows it ran stay
 * billed. Called on the queue's last attempt, and by the prune for a job left
 * active past retention.
 */
export async function failBatchJob(publicId: string, error: unknown): Promise<void> {
  const job = await findBatch(publicId)
  if (!job || !ACTIVE.includes(job.status))
    return
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000)
  log.error(`[batch] job ${publicId} failed: ${message}`)
  const processed = Math.min(completeResultLines(job.result_path), Number(job.rows))
  const finishedAt = now()
  const marked = await db.updateTable('geocode_batches')
    .set({ status: 'failed', processed, error: message, finished_at: finishedAt, updated_at: finishedAt } as never)
    .where('id', '=', job.id)
    .where('status', 'in', ACTIVE)
    .executeTakeFirst()
  if (changed(marked) !== 1)
    return
  const refunded = await refundUnprocessed(job, processed)
  await dispatchAsync('batch:failed', {
    teamId: Number(job.team_id),
    projectId: Number(job.project_id),
    apiKeyId: Number(job.api_key_id),
    id: publicId,
    mode: batchModeOf(job),
    rows: Number(job.rows),
    processed,
    refundedRows: refunded,
    createdAt: new Date(job.created_at).toISOString(),
    finishedAt,
    notify: batchNotifyOf(job),
  })
}

/**
 * Delete jobs and their files older than `privacy.retention.batchFilesDays`.
 * A job still queued or running that long is broken: it is failed first, so
 * its unrun rows are given back and the team is told.
 */
export async function pruneBatchJobs(at = new Date()): Promise<number> {
  const days = Number(config.mapshq.privacy.retention.batchFilesDays || 7)
  const cutoff = new Date(at.getTime() - days * 86_400_000).toISOString()
  const expired = await db.selectFrom('geocode_batches')
    .where('created_at', '<', cutoff)
    .select(['id', 'public_id', 'status', 'input_path', 'result_path'])
    .execute() as Array<Pick<BatchJobRecord, 'id' | 'public_id' | 'status' | 'input_path' | 'result_path'>>
  for (const job of expired) {
    if (ACTIVE.includes(job.status))
      await failBatchJob(job.public_id, new Error(`still ${job.status} after ${days} days`))
    removeFiles(job)
    await db.deleteFrom('geocode_batches').where('id', '=', job.id).execute()
  }
  return expired.length
}
