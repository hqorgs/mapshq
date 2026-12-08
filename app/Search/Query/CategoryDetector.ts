/**
 * Category taxonomy loader and category-query detector (#151).
 *
 * Reads the public taxonomy from `resources/search/categories.json` (mapped from
 * Overture places categories) and detects whole-query or proximity-qualified
 * category searches (`"coffee near me"`, `"pharmacy"`, `"apotheke in der nähe"`,
 * `"café près de moi"`) without hijacking street addresses that happen to contain
 * a category word (`"10 Park Lane"`, `"Bank Street"`).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { foldText } from '../normalize'

export interface CategoryDefinition {
  id: string
  overture: string[]
  labels: Record<string, string>
  synonyms: Record<string, string[]>
}

export interface PublicCategory {
  id: string
  label: string
  labels: Record<string, string>
}

export interface DetectedCategory {
  id: string
  label: string
  matchedPhrase: string
  /** True when the user added an explicit proximity qualifier (`near me`, `nearby`, etc.). */
  proximityIntent: boolean
}

const TAXONOMY_PATH = join(import.meta.dir, '../../../resources/search/categories.json')

const CATEGORIES: readonly CategoryDefinition[] = JSON.parse(readFileSync(TAXONOMY_PATH, 'utf8')) as CategoryDefinition[]

// Map Overture raw category slug -> public category id.
const OVERTURE_TO_PUBLIC = new Map<string, string>()
// Map folded synonym phrase -> category definition.
const PHRASE_TO_CATEGORY = new Map<string, CategoryDefinition>()
const BY_ID = new Map<string, CategoryDefinition>()

for (const cat of CATEGORIES) {
  BY_ID.set(cat.id, cat)
  OVERTURE_TO_PUBLIC.set(cat.id, cat.id)
  for (const ov of cat.overture)
    OVERTURE_TO_PUBLIC.set(ov.toLowerCase(), cat.id)
  PHRASE_TO_CATEGORY.set(foldText(cat.id.replaceAll('_', ' ')), cat)
  for (const label of Object.values(cat.labels)) {
    const f = foldText(label)
    if (f) PHRASE_TO_CATEGORY.set(f, cat)
  }
  for (const list of Object.values(cat.synonyms)) {
    for (const syn of list) {
      const f = foldText(syn)
      if (f) PHRASE_TO_CATEGORY.set(f, cat)
    }
  }
}

/** Trailing (or leading) proximity phrases per language, in folded form. */
const PROXIMITY_SUFFIXES: readonly string[] = [
  'near me', 'nearby', 'around me', 'close to me', 'closest', 'nearest',
  'pres de moi', 'a proximite', 'proche', 'autour de moi',
  'in der nahe', 'in meiner nahe', 'nahe',
  'cerca de mi', 'cerca', 'cercano', 'cercana',
  'vicino a me', 'vicino', 'nei dintorni',
  'bij mij in de buurt', 'in de buurt', 'dichtbij',
  'i narheten', 'nara mig',
  'lahella', 'lahellani',
  'perto de mim', 'proximo',
  'w poblizu', 'blisko mnie',
]

function primaryLang(language?: string): string {
  if (!language) return 'en'
  return foldText(language).split(' ')[0] || 'en'
}

/** Label of `cat` in `language`, falling back to English. */
export function categoryLabel(cat: CategoryDefinition, language?: string): string {
  const lang = primaryLang(language)
  return cat.labels[lang] ?? cat.labels.en ?? cat.id
}

/** List the public category taxonomy for `GET /v1/categories`. */
export function listCategories(language?: string): PublicCategory[] {
  return CATEGORIES.map(cat => ({
    id: cat.id,
    label: categoryLabel(cat, language),
    labels: cat.labels,
  }))
}

/** Look up a category definition by public id. */
export function categoryById(id: string): CategoryDefinition | undefined {
  return BY_ID.get(id.trim().toLowerCase())
}

/** Map an Overture places category slug to a public MapsHQ category id, or `undefined`. */
export function mapOvertureCategory(raw: string): string | undefined {
  return OVERTURE_TO_PUBLIC.get(raw.trim().toLowerCase())
}

/**
 * The public category of a place: the most precise element of its Overture
 * taxonomy path (`taxonomy.hierarchy`, top level first) that maps to one, so
 * an EV charger (`fueling_station > ev_charging_station`) is `ev_charging`,
 * not `fuel`. `basicCategory` answers when no element of the path does.
 */
export function publicCategoryOf(path: readonly string[], basicCategory?: string): string | undefined {
  for (let i = path.length - 1; i >= 0; i--) {
    const id = mapOvertureCategory(path[i]!)
    if (id)
      return id
  }
  return basicCategory ? mapOvertureCategory(basicCategory) : undefined
}

/**
 * Detect whether `rawQuery` is a category search (whole-query or with a
 * localized proximity suffix like `"near me"`).
 *
 * Returns `null` for queries with house numbers or extra words (e.g. `"10 Park
 * Lane"`, `"Bank Street London"`), so address resolution is never hijacked.
 */
export function detectCategoryQuery(rawQuery: string, language?: string): DetectedCategory | null {
  const folded = foldText(rawQuery)
  if (!folded || /\d/.test(folded))
    return null

  // 1. Exact whole-query match.
  const exact = PHRASE_TO_CATEGORY.get(folded)
  if (exact) {
    return {
      id: exact.id,
      label: categoryLabel(exact, language),
      matchedPhrase: folded,
      proximityIntent: false,
    }
  }

  // 2. Strip a known proximity suffix (`coffee near me`, `apotheke in der nahe`) or leading `nearest`/`closest`.
  for (const suffix of PROXIMITY_SUFFIXES) {
    if (folded.endsWith(` ${suffix}`)) {
      const core = folded.slice(0, folded.length - suffix.length - 1).trim()
      const hit = PHRASE_TO_CATEGORY.get(core)
      if (hit) {
        return {
          id: hit.id,
          label: categoryLabel(hit, language),
          matchedPhrase: core,
          proximityIntent: true,
        }
      }
    }
    if (folded.startsWith(`${suffix} `)) {
      const core = folded.slice(suffix.length + 1).trim()
      const hit = PHRASE_TO_CATEGORY.get(core)
      if (hit) {
        return {
          id: hit.id,
          label: categoryLabel(hit, language),
          matchedPhrase: core,
          proximityIntent: true,
        }
      }
    }
  }

  return null
}

/** Prefix suggestions over the public taxonomy (for partial category typing without location). */
export function suggestCategoriesByPrefix(rawQuery: string, language?: string, limit = 5): PublicCategory[] {
  const folded = foldText(rawQuery)
  if (!folded || /\d/.test(folded))
    return []
  const matches: PublicCategory[] = []
  const seen = new Set<string>()
  for (const [phrase, cat] of PHRASE_TO_CATEGORY) {
    if (seen.has(cat.id)) continue
    if (phrase === folded || phrase.startsWith(folded)) {
      seen.add(cat.id)
      matches.push({ id: cat.id, label: categoryLabel(cat, language), labels: cat.labels })
      if (matches.length >= limit) break
    }
  }
  return matches
}
