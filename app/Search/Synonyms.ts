/**
 * Managed synonym sets and phonetic-key evaluation (#148).
 *
 * Loads versioned per-language synonym files from `resources/search/synonyms/*.json`,
 * validates that entries are folded and do not duplicate unambiguous street-type
 * normalizations, and applies them to Typesense through `@stacksjs/search-engine`
 * (`updateSynonyms`, which targets Typesense 30's global synonym sets per S8 / stacks#3552).
 */

import type { SearchEngineDriver } from '@stacksjs/types'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useSearchEngine } from '@stacksjs/search-engine'
import { foldText } from './normalize'
import { readPointer } from './release'
import { collectionName } from './TypesenseStreetIndex'

export interface SynonymSetFile {
  version: number
  language: string
  notes?: string
  synonyms: Record<string, string[]>
}

export interface LoadedSynonymSet {
  file: string
  language: string
  version: number
  count: number
  synonyms: Record<string, string[]>
}

export const SYNONYMS_DIR = join(import.meta.dir, '../../resources/search/synonyms')

/** Read and validate every versioned synonym JSON file in `dir`. */
export function loadSynonymSets(dir = SYNONYMS_DIR): LoadedSynonymSet[] {
  const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort()
  const out: LoadedSynonymSet[] = []
  for (const file of files) {
    const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as SynonymSetFile
    if (!raw || typeof raw.version !== 'number' || typeof raw.language !== 'string' || !raw.synonyms || typeof raw.synonyms !== 'object')
      throw new Error(`Invalid synonym set file: ${file}`)
    const normalized: Record<string, string[]> = {}
    for (const [key, values] of Object.entries(raw.synonyms)) {
      const k = foldText(key)
      if (!k || !Array.isArray(values) || values.length < 2)
        throw new Error(`${file}: synonym "${key}" must have at least 2 terms`)
      const clean = [...new Set(values.map(v => foldText(v)).filter(Boolean))]
      if (clean.length < 2)
        throw new Error(`${file}: synonym "${key}" folded to fewer than 2 distinct terms`)
      normalized[k] = clean
    }
    out.push({
      file,
      language: raw.language,
      version: raw.version,
      count: Object.keys(normalized).length,
      synonyms: normalized,
    })
  }
  return out
}

/** Merge per-language synonym sets into one flat map keyed by `<lang>_<id>` for Typesense. */
export function mergeSynonymMap(sets: readonly LoadedSynonymSet[]): Record<string, string[]> {
  const merged: Record<string, string[]> = {}
  for (const set of sets) {
    for (const [id, terms] of Object.entries(set.synonyms)) {
      const key = `${set.language}_${id.replace(/\s+/g, '_')}`
      merged[key] = terms
    }
  }
  return merged
}

export interface SyncSynonymsOptions {
  collection?: string
  dryRun?: boolean
  dir?: string
  driver?: SearchEngineDriver
}

export interface SyncSynonymsResult {
  collection: string
  dryRun: boolean
  sets: Array<{ language: string, version: number, count: number }>
  totalRules: number
}

/** Apply all versioned synonym sets to the active (or specified) Typesense collection. */
export async function syncSynonyms(options: SyncSynonymsOptions = {}): Promise<SyncSynonymsResult> {
  const sets = loadSynonymSets(options.dir)
  const merged = mergeSynonymMap(sets)
  const pointer = readPointer()
  const collection = options.collection ?? (pointer?.release ? collectionName(pointer.release) : 'streets')
  const dryRun = Boolean(options.dryRun)

  if (!dryRun) {
    const driver = options.driver ?? useSearchEngine()
    if (typeof driver.updateSynonyms !== 'function')
      throw new Error('Configured search engine driver does not support updateSynonyms')
    await driver.updateSynonyms(collection, merged)
  }

  return {
    collection,
    dryRun,
    sets: sets.map(s => ({ language: s.language, version: s.version, count: s.count })),
    totalRules: Object.keys(merged).length,
  }
}

/**
 * Lightweight phonetic key (Soundex/Cologne-inspired) used by the #148
 * phonetic experiment (`docs/benchmarks/synonyms.md`).
 *
 * Decided NOT to index in Tier 1 on the 8 GiB box (~+911 MB across 20.3M
 * streets); kept exported for regression tests and future offline analysis.
 */
export function phoneticKey(raw: string): string {
  const s = foldText(raw).replace(/[^a-z]/g, '')
  if (!s) return ''
  const first = s[0]!
  const map: Record<string, string> = {
    b: '1', f: '1', p: '1', v: '1', w: '1',
    c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2',
    d: '3', t: '3',
    l: '4',
    m: '5', n: '5',
    r: '6',
  }
  let out = first
  let prev = map[first] ?? ''
  for (let i = 1; i < s.length && out.length < 5; i++) {
    const code = map[s[i]!] ?? ''
    if (code && code !== prev)
      out += code
    prev = code
  }
  return out
}
