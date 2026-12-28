/**
 * US Census TIGER/Line files: where a vintage's layers are, and how to name
 * and fetch them. Three layers are read:
 *
 * - ADDRFEAT, address ranges (#28): one shapefile per county,
 *   `tl_<vintage>_<county FIPS>_addrfeat.zip`. Each record is one street edge
 *   under one of its names (an edge with an alternate name appears once per
 *   name), with a from and to house number, a parity and a ZIP code for each
 *   side, and the edge's line (NAD83). The from number belongs to the edge's
 *   first vertex.
 * - PLACE, municipalities (#29): one shapefile per state,
 *   `tl_<vintage>_<state FIPS>_place.zip`, with every incorporated place and
 *   census-designated place as a polygon. Places of one state never overlap.
 * - ZCTA520, ZIP code areas (#407): one shapefile for the whole country,
 *   `tl_<vintage>_us_zcta520.zip`: the census blocks of 2020 whose addresses
 *   mostly have one ZIP code, as a polygon. Where nobody lives there is none.
 */

import type { KeptSource } from '../KeptSources'
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { keptSource } from '../KeptSources'

export const TIGER_BASE_URL = 'https://www2.census.gov/geo/tiger'

/** The `DataSource` TIGER/Line data is recorded under (database/data/coverage-matrix.json, ADR 0003 S34). */
export const TIGER_SOURCE_SLUG = 'tiger-us'

/** Seconds to leave the server alone after each 429 in a row that does not say how long. */
const BUSY_WAITS_S = [60, 120, 300, 600, 900]
/** Longer than this no build waits. */
const LONGEST_WAIT_S = 3_600

const ZIP_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04])

export type TigerLayer = 'ADDRFEAT' | 'PLACE' | 'ZCTA520'

/** What one file of a layer covers: a county (5-digit FIPS), a state (2-digit FIPS) or the country (`us`). */
const LAYERS: Readonly<Record<TigerLayer, { suffix: string, code: string, unit: string }>> = {
  ADDRFEAT: { suffix: 'addrfeat', code: '\\d{5}', unit: 'county' },
  PLACE: { suffix: 'place', code: '\\d{2}', unit: 'state' },
  ZCTA520: { suffix: 'zcta520', code: 'us', unit: 'country' },
}

/** `county 48091`, for a message. */
export const tigerFileUnit = (layer: TigerLayer, code: string): string => `${LAYERS[layer].unit} ${code}`

/** The directory of a vintage's files of one layer. */
export function tigerLayerDir(vintage: string, layer: TigerLayer): string {
  return `${TIGER_BASE_URL}/TIGER${assertVintage(vintage)}/${layer}/`
}

/** The file name of one county's (ADDRFEAT), one state's (PLACE) or the country's (ZCTA520) file. */
export function tigerFileName(vintage: string, layer: TigerLayer, code: string): string {
  const { suffix, code: pattern, unit } = LAYERS[layer]
  if (!new RegExp(`^${pattern}$`).test(code))
    throw new Error(`Not a ${unit} FIPS code: ${code}`)
  return `tl_${assertVintage(vintage)}_${code}_${suffix}.zip`
}

/** The FIPS codes a vintage's directory listing of one layer links to, sorted. */
export function codesInListing(html: string, vintage: string, layer: TigerLayer): string[] {
  const { suffix, code } = LAYERS[layer]
  const pattern = new RegExp(`href="tl_${assertVintage(vintage)}_(${code})_${suffix}\\.zip"`, 'g')
  return [...new Set([...html.matchAll(pattern)].map(match => match[1]!))].sort()
}

/** The USPS code of a state or territory, by its FIPS code (the first two digits of a county's). */
export const STATE_BY_FIPS: Readonly<Record<string, string>> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
  '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
  '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
  '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
  '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
  '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY',
  '60': 'AS', '66': 'GU', '69': 'MP', '72': 'PR', '78': 'VI',
}

/** The FIPS codes in `codes` (counties or states) that belong to `states` (USPS codes); every one when `states` is empty. */
export function codesOfStates(codes: readonly string[], states: readonly string[]): string[] {
  if (!states.length)
    return [...codes]
  const wanted = new Set(states.map(s => s.trim().toUpperCase()))
  const unknown = [...wanted].filter(code => !Object.values(STATE_BY_FIPS).includes(code))
  if (unknown.length)
    throw new Error(`Not US state or territory codes: ${unknown.join(', ')}`)
  return codes.filter(code => wanted.has(STATE_BY_FIPS[code.slice(0, 2)] ?? ''))
}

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
  const listingCopy = kept(options.vintage, `${LAYERS[options.layer].suffix}.html`)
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

/** Where a vintage's files of one layer are kept between builds: `<build root>/sources/tiger/<vintage>/<layer>`. */
export function tigerCacheDir(buildRoot: string, vintage: string, layer: TigerLayer): string {
  return join(buildRoot, 'sources', 'tiger', assertVintage(vintage), LAYERS[layer].suffix)
}

function assertVintage(vintage: string): string {
  if (!/^\d{4}$/.test(vintage))
    throw new Error(`Not a TIGER vintage (a year): ${vintage}`)
  return vintage
}
