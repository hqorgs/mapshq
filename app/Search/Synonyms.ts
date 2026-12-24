/**
 * Managed synonym sets (#148): versioned per-language files in
 * `resources/search/synonyms/*.json`. A query that holds one form of a set
 * is also searched with the other (`otherSpelling` in `Query/hypotheses.ts`),
 * so they work on every engine and as soon as the code is deployed.
 */

import type { Language } from './profiles/languages'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from './normalize'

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

let byLanguage: Map<string, string[][]> | undefined

/** The sets of these languages, each a list of folded forms that mean the same. Read once per process. */
export function synonymsFor(languages: readonly Language[]): string[][] {
  byLanguage ??= new Map(loadSynonymSets().map(set => [set.language, Object.values(set.synonyms)]))
  return languages.flatMap(language => byLanguage!.get(language) ?? [])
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
