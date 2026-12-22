/**
 * The names a place goes by, per language (#29, #149), from GeoNames'
 * `alternateNamesV2` table (CC BY 4.0, the place source's own licence row).
 *
 * The places table lists every transliteration of a name without saying in
 * which language: Munich has 60, and a document has room for 12, so picking
 * among them kept "mwnkh" and lost "münchen". This table says which language
 * each name is in, so a place keeps its own languages' names and the English
 * one, and answers `lang` with the right one.
 */

import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { findZipEntry, zipEntryStream } from './ZipEntry'

export const ALTERNATE_NAMES_URL = 'https://download.geonames.org/export/dump/alternateNamesV2.zip'
const ENTRY = 'alternateNamesV2.txt'

export interface PlaceNames {
  /** The name to show per language. */
  display: Record<string, string>
  /** Every current name in the wanted languages, the shown ones first. */
  names: string[]
}

/** The archive, downloaded once into `cacheDir`. */
export async function downloadAlternateNames(cacheDir: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const file = join(cacheDir, 'alternateNamesV2.zip')
  if (existsSync(file))
    return file
  mkdirSync(cacheDir, { recursive: true })
  const response = await fetchImpl(ALTERNATE_NAMES_URL)
  if (!response.ok)
    throw new Error(`GeoNames alternate names: download answered ${response.status}`)
  const partial = `${file}.part`
  await Bun.write(partial, response)
  renameSync(partial, file)
  return file
}

interface Candidate { lang: string, name: string, rank: number }

/** Preferred and full names first; a short form ("New York") after the full one. */
function rankOf(preferred: boolean, short: boolean): number {
  return (preferred ? 0 : 2) + (short ? 1 : 0)
}

/**
 * The names of the places in `languages` (GeoNames id to wanted ISO 639-1
 * codes), leaving out historic and colloquial ones.
 */
export async function readPlaceNames(zipFile: string, languages: ReadonlyMap<number, readonly string[]>): Promise<Map<number, PlaceNames>> {
  const entry = findZipEntry(zipFile, ENTRY)
  if (!entry)
    throw new Error(`${zipFile} holds no ${ENTRY}`)
  const found = new Map<number, Candidate[]>()
  // alternateNameId, geonameid, isolanguage, name, isPreferred, isShort, isColloquial, isHistoric, from, to
  const take = (line: string): void => {
    const [, geoname, lang, name, preferred, short, colloquial, historic] = line.split('\t')
    if (!lang || !name || colloquial === '1' || historic === '1')
      return
    const id = Number(geoname)
    if (!languages.get(id)?.includes(lang))
      return
    const list = found.get(id) ?? []
    list.push({ lang, name: name.trim(), rank: rankOf(preferred === '1', short === '1') })
    found.set(id, list)
  }
  let rest = ''
  for await (const text of zipEntryStream(zipFile, entry).pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
    const lines = (rest + text).split('\n')
    rest = lines.pop()!
    for (const line of lines) take(line)
  }
  take(rest)

  const out = new Map<number, PlaceNames>()
  for (const [id, candidates] of found) {
    // Stable: within a rank the table's order (oldest record first) holds.
    const ordered = candidates.sort((a, b) => a.rank - b.rank)
    const display: Record<string, string> = {}
    for (const c of ordered) display[c.lang] ??= c.name
    out.set(id, { display, names: [...new Set([...Object.values(display), ...ordered.map(c => c.name)])] })
  }
  return out
}
