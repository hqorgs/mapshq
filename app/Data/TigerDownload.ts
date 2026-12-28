/**
 * Downloads US Census TIGER/Line files, once: later builds read our own copy
 * (#437). Apart from `sources/tiger.ts`, whose names the store's worker loads
 * too, and which must not bring the storage disks along.
 */

import type { KeptSource } from './KeptSources'
import type { TigerLayer } from './sources/tiger'
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { keptSource } from './KeptSources'
import { codesInListing, codesOfStates, tigerFileName, tigerLayerDir, tigerListingName } from './sources/tiger'

/** Seconds to leave the server alone after each 429 in a row that does not say how long. */
const BUSY_WAITS_S = [60, 120, 300, 600, 900]
/** Longer than this no build waits. */
const LONGEST_WAIT_S = 3_600

const ZIP_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04])

export interface TigerDownloadOptions {
  vintage: string
  layer: TigerLayer
  /** USPS codes; every state and territory when empty. */
  states: readonly string[]
  /** Where the zips are kept between runs. */
  dir: string
  /** Downloads in flight at once. */
  concurrency?: number
  fetch?: typeof fetch
  /** Pause before a file that came back as something else is asked for once more. */
  retryMs?: number
  /** Our own copy of a file (app/Data/KeptSources.ts); null for none. */
  kept?: (vintage: string, file: string) => KeptSource | null
  sleep?: (ms: number) => Promise<unknown>
  onProgress?: (done: number, total: number) => void
}

export interface TigerDownloads {
  /** One file per county (ADDRFEAT) or state (PLACE), by FIPS code, or the country's one. */
  files: { code: string, path: string, vintage: string }[]
  /** The files the server would not hand over in the vintage asked for, taken from the year before. */
  older: { code: string, vintage: string }[]
  /** How many the server was asked for this run. The rest were here, or among our own copies. */
  fetched: number
}

/**
 * Downloads a layer's files of `states` for a vintage into `dir`. A file
 * already there is kept; each new one is written beside it and renamed into
 * place once complete, so an interrupted run leaves no partial zip behind.
 *
 * The Census server's firewall answers some file names it lists with a
 * "Request Rejected" page and status 200 (tl_2026_30005_addrfeat.zip on
 * 2026-12-25). So what arrives has to be a zip. One that is refused twice is
 * taken from the vintage before, under that vintage's own name, and named in
 * `older`: a county a year behind serves better than a county without ranges.
 *
 * Each file is asked of the server once and then read from our own copy
 * (#437): a build machine starts empty, and one of the thousands of county
 * files it asked for again was answered 429 on 2026-12-28, which cost the
 * build its United States. A 429 stops every download for as long as the
 * server says.
 */
export async function downloadTigerLayer(options: TigerDownloadOptions): Promise<TigerDownloads> {
  const kept = options.kept ?? ((vintage: string, file: string) => keptSource('tiger', vintage, file))
  const sleep = options.sleep ?? Bun.sleep
  /** When the server may be asked again. */
  let quietUntil = 0
  const get = async (url: string): Promise<Response> => {
    for (let wait = 0; ; wait++) {
      while (quietUntil > Date.now())
        await sleep(quietUntil - Date.now())
      const response = await (options.fetch ?? fetch)(url)
      if (response.status !== 429 || wait === BUSY_WAITS_S.length)
        return response
      const asked = Number(response.headers.get('retry-after'))
      const seconds = asked > 0 ? asked : BUSY_WAITS_S[wait]!
      if (seconds > LONGEST_WAIT_S)
        return response
      log.warn(`TIGER ${options.vintage}: too many requests at ${url}, waiting ${seconds} s`)
      quietUntil = Math.max(quietUntil, Date.now() + seconds * 1000)
    }
  }
  const listingUrl = tigerLayerDir(options.vintage, options.layer)
  mkdirSync(options.dir, { recursive: true })
  const listed = join(options.dir, 'listing.html')
  const listingCopy = kept(options.vintage, tigerListingName(options.layer))
  const answer = await get(listingUrl)
  let listing = answer.ok ? await answer.text() : ''
  const listsFiles = codesInListing(listing, options.vintage, options.layer).length > 0
  if (listsFiles)
    await Bun.write(listed, listing)
  else if (await listingCopy?.fetch(listed))
    listing = await Bun.file(listed).text()
  else if (!answer.ok)
    throw new Error(`TIGER ${options.vintage}: ${listingUrl} answered ${answer.status}`)
  const codes = codesOfStates(codesInListing(listing, options.vintage, options.layer), options.states)
  if (!codes.length)
    throw new Error(`TIGER ${options.vintage}: ${listingUrl} lists no ${options.layer} files${options.states.length ? ` for ${options.states.join(', ')}` : ''}`)

  const files = codes.map(code => ({ code, path: join(options.dir, tigerFileName(options.vintage, options.layer, code)), vintage: options.vintage }))
  const missing = files.filter(file => !isZip(file.path))
  let done = files.length - missing.length
  options.onProgress?.(done, files.length)
  /** Whether the server handed over a zip, now at `path`. */
  const download = async (vintage: string, code: string, path: string): Promise<boolean> => {
    const url = `${tigerLayerDir(vintage, options.layer)}${tigerFileName(vintage, options.layer, code)}`
    const response = await get(url)
    if (!response.ok)
      throw new Error(`TIGER ${vintage}: ${url} answered ${response.status}`)
    const partial = `${path}.part`
    rmSync(partial, { force: true })
    await Bun.write(partial, response)
    if (!isZip(partial)) {
      rmSync(partial, { force: true })
      return false
    }
    renameSync(partial, path)
    return true
  }
  /** Whether we have our own copy, now at `path`. */
  const fetchKept = async (vintage: string, code: string, path: string): Promise<boolean> => {
    const partial = `${path}.part`
    if (!await kept(vintage, tigerFileName(vintage, options.layer, code))?.fetch(partial) || !isZip(partial))
      return false
    renameSync(partial, path)
    return true
  }
  const keep = async (vintage: string, code: string, path: string): Promise<void> => {
    await kept(vintage, tigerFileName(vintage, options.layer, code))?.keep(path)
  }
  const queue: typeof files = []
  await inParallel(missing, 16, async (file) => {
    if (await fetchKept(file.vintage, file.code, file.path))
      options.onProgress?.(++done, files.length)
    else
      queue.push(file)
  })
  queue.sort((a, b) => a.code < b.code ? -1 : 1)
  const before = String(Number(options.vintage) - 1)
  const fetched = queue.length
  await inParallel(queue, options.concurrency ?? 4, async (file) => {
    let arrived = await download(file.vintage, file.code, file.path)
    if (!arrived) {
      await sleep(options.retryMs ?? 5_000)
      arrived = await download(file.vintage, file.code, file.path)
    }
    if (!arrived) {
      rmSync(file.path, { force: true })
      file.path = join(options.dir, tigerFileName(before, options.layer, file.code))
      file.vintage = before
      if (!isZip(file.path) && !await fetchKept(before, file.code, file.path) && !await download(before, file.code, file.path))
        throw new Error(`TIGER ${options.vintage}: the server hands over no ${options.layer} zip for ${file.code}, nor one of ${before}`)
    }
    await keep(file.vintage, file.code, file.path)
    options.onProgress?.(++done, files.length)
  })
  if (listsFiles)
    await listingCopy?.keep(listed)
  return { files, fetched, older: files.filter(file => file.vintage !== options.vintage).map(({ code, vintage }) => ({ code, vintage })) }
}

/** Runs `work` on every item, up to `workers` at once. */
async function inParallel<T>(items: readonly T[], workers: number, work: (item: T) => Promise<void>): Promise<void> {
  const rest = [...items]
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, rest.length)) }, async () => {
    for (let item = rest.shift(); item !== undefined; item = rest.shift())
      await work(item)
  }))
}

/** Whether `path` holds a zip, by its first bytes. */
function isZip(path: string): boolean {
  if (!existsSync(path))
    return false
  const head = Buffer.alloc(4)
  const file = openSync(path, 'r')
  try {
    return readSync(file, head, 0, 4, 0) === 4 && head.equals(ZIP_MAGIC)
  }
  finally {
    closeSync(file)
  }
}
