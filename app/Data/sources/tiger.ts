/**
 * US Census TIGER/Line address ranges (#28): where a vintage's ADDRFEAT files
 * are, and how to name them.
 *
 * ADDRFEAT holds one shapefile per county, `tl_<vintage>_<county FIPS>_addrfeat.zip`.
 * Each record is one street edge under one of its names (an edge with an
 * alternate name appears once per name), with a from and to house number,
 * a parity and a ZIP code for each side, and the edge's line (NAD83).
 * The from number belongs to the edge's first vertex.
 */

import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const TIGER_BASE_URL = 'https://www2.census.gov/geo/tiger'

/** The `DataSource` the ranges are recorded under (database/data/coverage-matrix.json, ADR 0003 S34). */
export const TIGER_SOURCE_SLUG = 'tiger-us'

/** The directory of a vintage's ADDRFEAT files. */
export function tigerAddrfeatDir(vintage: string): string {
  return `${TIGER_BASE_URL}/TIGER${assertVintage(vintage)}/ADDRFEAT/`
}

/** The file name of one county's ADDRFEAT file. */
export function tigerAddrfeatFile(vintage: string, county: string): string {
  if (!/^\d{5}$/.test(county))
    throw new Error(`Not a county FIPS code: ${county}`)
  return `tl_${assertVintage(vintage)}_${county}_addrfeat.zip`
}

/** The county FIPS codes a vintage's directory listing links to, sorted. */
export function countiesInListing(html: string, vintage: string): string[] {
  const pattern = new RegExp(`href="tl_${assertVintage(vintage)}_(\\d{5})_addrfeat\\.zip"`, 'g')
  return [...new Set([...html.matchAll(pattern)].map(match => match[1]!))].sort()
}

/** The USPS code of a state or territory, by the first two digits of a county FIPS code. */
export const STATE_BY_FIPS: Readonly<Record<string, string>> = {
  '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
  '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
  '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
  '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
  '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
  '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY',
  '60': 'AS', '66': 'GU', '69': 'MP', '72': 'PR', '78': 'VI',
}

/** County FIPS codes in `counties` that belong to `states` (USPS codes); every county when `states` is empty. */
export function countiesOfStates(counties: readonly string[], states: readonly string[]): string[] {
  if (!states.length)
    return [...counties]
  const wanted = new Set(states.map(s => s.trim().toUpperCase()))
  const unknown = [...wanted].filter(code => !Object.values(STATE_BY_FIPS).includes(code))
  if (unknown.length)
    throw new Error(`Not US state or territory codes: ${unknown.join(', ')}`)
  return counties.filter(county => wanted.has(STATE_BY_FIPS[county.slice(0, 2)] ?? ''))
}

export interface TigerDownloadOptions {
  vintage: string
  /** USPS codes; every state and territory when empty. */
  states: readonly string[]
  /** Where the county zips are kept between runs. */
  dir: string
  /** Downloads in flight at once. */
  concurrency?: number
  fetch?: typeof fetch
  onProgress?: (done: number, total: number) => void
}

export interface TigerDownloads {
  files: { county: string, path: string }[]
  /** How many were fetched this run, the rest being kept from an earlier one. */
  fetched: number
}

/**
 * Downloads the ADDRFEAT files of `states` for a vintage into `dir`. A file
 * already there is kept; each new one is written beside it and renamed into
 * place once complete, so an interrupted run leaves no partial zip behind.
 */
export async function downloadTigerCounties(options: TigerDownloadOptions): Promise<TigerDownloads> {
  const get = options.fetch ?? fetch
  const listingUrl = tigerAddrfeatDir(options.vintage)
  const listing = await get(listingUrl)
  if (!listing.ok)
    throw new Error(`TIGER ${options.vintage}: ${listingUrl} answered ${listing.status}`)
  const counties = countiesOfStates(countiesInListing(await listing.text(), options.vintage), options.states)
  if (!counties.length)
    throw new Error(`TIGER ${options.vintage}: ${listingUrl} lists no ADDRFEAT files${options.states.length ? ` for ${options.states.join(', ')}` : ''}`)
  mkdirSync(options.dir, { recursive: true })

  const files = counties.map(county => ({ county, path: join(options.dir, tigerAddrfeatFile(options.vintage, county)) }))
  const queue = files.filter(file => !(existsSync(file.path) && statSync(file.path).size > 0))
  let done = files.length - queue.length
  options.onProgress?.(done, files.length)
  const worker = async (): Promise<void> => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const url = `${listingUrl}${tigerAddrfeatFile(options.vintage, file.county)}`
      const response = await get(url)
      if (!response.ok)
        throw new Error(`TIGER ${options.vintage}: ${url} answered ${response.status}`)
      const partial = `${file.path}.part`
      rmSync(partial, { force: true })
      await Bun.write(partial, response)
      renameSync(partial, file.path)
      options.onProgress?.(++done, files.length)
    }
  }
  const fetched = queue.length
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 4, queue.length)) }, worker))
  return { files, fetched }
}

function assertVintage(vintage: string): string {
  if (!/^\d{4}$/.test(vintage))
    throw new Error(`Not a TIGER vintage (a year): ${vintage}`)
  return vintage
}
