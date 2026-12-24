/**
 * Multilingual and alternate-language street and place name handling (#149).
 *
 * Bilingual regions (Belgium, Canada, Switzerland, Finland, Spain, Italy,
 * Luxembourg, Ireland, Faroe Islands) carry streets and localities in more
 * than one official language. This module:
 * - detects which official language of a country profile a street name uses
 *   from its street-type vocabulary and compound suffixes
 * - extracts per-language display names and folded `name_alt` entries from
 *   bilingual strings (`Rue Neuve / Nieuwstraat`, `Via Roma - Romstraße`)
 * - merges duplicate same-street Tier 1 documents across languages into one
 *   document (keeping the primary id, combining `name_alt` and `d_names`)
 * - attaches language-keyed display names to place documents
 */

import type { CountryProfile } from '../Search/CountryProfile'
import type { Language } from '../Search/profiles/languages'
import type { StreetImportDocument } from './StreetDocument'
import { canonicalStreet, nameForms } from '../Search/CountryProfile'
import { foldText, foldWords } from '../Search/normalize'
import { profileFor } from '../Search/profiles'
import { COMPOUND_SUFFIXES, linkWordsOf, MIN_COMPOUND_STEM, STREET_TYPES } from '../Search/profiles/languages'
import { haversineMeters } from '../Search/StreetIndex'

export type LanguageDisplayMap = Record<string, { street?: string, locality?: string }>

// Pre-index language-specific street type forms so detection is O(tokens).
const FORM_LANGUAGES = new Map<string, Set<Language>>()
const SUFFIX_LANGUAGES = new Map<string, Set<Language>>()

for (const st of STREET_TYPES) {
  for (const [lang, forms] of Object.entries(st.forms) as Array<[Language, readonly string[]]>) {
    for (const form of forms) {
      let set = FORM_LANGUAGES.get(form)
      if (!set) {
        set = new Set<Language>()
        FORM_LANGUAGES.set(form, set)
      }
      set.add(lang)
    }
  }
}

for (const [lang, suffixes] of Object.entries(COMPOUND_SUFFIXES) as Array<[Language, readonly string[]]>) {
  for (const suffix of suffixes) {
    let set = SUFFIX_LANGUAGES.get(suffix)
    if (!set) {
      set = new Set<Language>()
      SUFFIX_LANGUAGES.set(suffix, set)
    }
    set.add(lang)
  }
}

/**
 * Detect which of `profile.languages` a raw street name belongs to, based on
 * its street-type words and glued compound suffixes. Returns `undefined` when
 * the name is ambiguous across multiple official languages or has no cue.
 */
export function detectStreetLanguage(raw: string, profile: CountryProfile): Language | undefined {
  if (profile.languages.length === 1)
    return profile.languages[0]
  const allowed = new Set<Language>(profile.languages)
  const scores = new Map<Language, number>()
  const addScore = (langs: Set<Language> | undefined, baseWeight: number): void => {
    if (!langs) return
    const matching = [...langs].filter(l => allowed.has(l))
    if (matching.length === 0) return
    // Unique match among the country's official languages gets a strong boost; shared words get weak weight.
    const weight = matching.length === 1 ? baseWeight * 3 : baseWeight / matching.length
    for (const l of matching)
      scores.set(l, (scores.get(l) ?? 0) + weight)
  }

  const words = foldWords(raw)
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    // Check two-word street types (e.g. `p zza`) and single-word types.
    if (i + 1 < words.length)
      addScore(FORM_LANGUAGES.get(`${w} ${words[i + 1]!}`), 2)
    addScore(FORM_LANGUAGES.get(w), 2)

    // Check glued compound suffixes (e.g. `Nieuwstraat`, `Mannerheimintie`, `Bahnhofstrasse`).
    for (const suffix of profile.compoundSuffixes) {
      if (w.length >= suffix.length + MIN_COMPOUND_STEM && w.endsWith(suffix)) {
        addScore(SUFFIX_LANGUAGES.get(suffix), 3)
        break
      }
    }
  }

  if (scores.size === 0)
    return undefined
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])
  if (ranked.length >= 2 && Math.abs(ranked[0]![1] - ranked[1]![1]) < 0.01)
    return undefined
  return ranked[0]![0]
}

/** Split a bilingual display string (`Rue Neuve / Nieuwstraat`, `Via Roma - Romstraße`). */
export function splitBilingualParts(raw: string): string[] {
  const parts = raw.split(/\s+[/–-]\s+/).map(s => s.trim()).filter(Boolean)
  return parts.length > 1 ? parts : []
}

/**
 * Extract per-language display names and folded canonical alternates from a
 * single raw street name (which may be bilingual like `"Rue Neuve / Nieuwstraat"`).
 */
export function extractStreetLanguageNames(
  rawStreet: string,
  rawLocality: string,
  profile: CountryProfile | undefined,
): { names: LanguageDisplayMap, alt: string[] } {
  const names: LanguageDisplayMap = {}
  const alt = new Set<string>()
  if (!profile || profile.languages.length <= 1)
    return { names, alt: [] }

  const streetParts = splitBilingualParts(rawStreet)
  const localityParts = splitBilingualParts(rawLocality)

  if (streetParts.length > 1) {
    const unassigned: string[] = []
    for (const part of streetParts) {
      const c = canonicalStreet(part, profile)
      if (c.name) alt.add(c.name)
      for (const a of c.alt) alt.add(a)
      const lang = detectStreetLanguage(part, profile)
      if (lang && !names[lang]?.street) {
        names[lang] = { ...names[lang], street: part }
      }
      else {
        unassigned.push(part)
      }
    }
    // Assign remaining halves in profile language order when one half was unambiguously detected.
    if (unassigned.length > 0 && Object.keys(names).length > 0) {
      for (const lang of profile.languages) {
        if (!names[lang]?.street && unassigned.length > 0) {
          names[lang] = { ...names[lang], street: unassigned.shift()! }
        }
      }
    }
  }
  else if (rawStreet.trim()) {
    const lang = detectStreetLanguage(rawStreet, profile)
    if (lang)
      names[lang] = { ...names[lang], street: rawStreet.trim() }
  }

  if (localityParts.length > 1 && localityParts.length <= profile.languages.length) {
    localityParts.forEach((loc, idx) => {
      const lang = profile.languages[idx]
      if (lang)
        names[lang] = { ...names[lang], locality: loc }
    })
  }

  return { names, alt: [...alt] }
}

function bboxesOverlapOrNear(a: readonly [number, number, number, number], b: readonly [number, number, number, number], padDeg = 0.0015): boolean {
  return !(a[2] + padDeg < b[0] || b[2] + padDeg < a[0] || a[3] + padDeg < b[1] || b[3] + padDeg < a[1])
}

function shareAny(a: readonly string[], b: readonly string[]): boolean {
  if (!a.length || !b.length) return true
  const set = new Set(a)
  return b.some(x => set.has(x))
}

function mergeTwoBilingualDocs(primary: StreetImportDocument, secondary: StreetImportDocument, profile: CountryProfile): StreetImportDocument {
  const alt = new Set<string>([...primary.name_alt, secondary.name, ...secondary.name_alt])
  const secFolded = foldText(secondary.d_street)
  if (secFolded) alt.add(secFolded)
  const priFolded = foldText(primary.d_street)
  if (priFolded) alt.add(priFolded)
  alt.delete(primary.name)
  alt.delete('')

  const locality = [...new Set([...primary.locality, ...secondary.locality])]
  const region = [...new Set([...primary.region, ...secondary.region])]
  const postcodes = [...new Set([...primary.postcodes, ...secondary.postcodes])].sort()

  const names: LanguageDisplayMap = {}
  const copyNames = (src: LanguageDisplayMap | undefined): void => {
    if (!src) return
    for (const [lang, entry] of Object.entries(src)) {
      names[lang] = { ...names[lang], ...entry }
    }
  }
  copyNames(primary.d_names)
  copyNames(secondary.d_names)

  const pLang = detectStreetLanguage(primary.d_street, profile)
  const sLang = detectStreetLanguage(secondary.d_street, profile)
  if (pLang && !names[pLang]?.street)
    names[pLang] = { ...names[pLang], street: primary.d_street, ...(primary.d_locality ? { locality: names[pLang]?.locality ?? primary.d_locality } : {}) }
  if (sLang && !names[sLang]?.street)
    names[sLang] = { ...names[sLang], street: secondary.d_street, ...(secondary.d_locality ? { locality: names[sLang]?.locality ?? secondary.d_locality } : {}) }

  const totalAddr = primary.n_addr + secondary.n_addr
  const lat = totalAddr > 0
    ? Math.round(((primary.location[0] * primary.n_addr + secondary.location[0] * secondary.n_addr) / totalAddr) * 1e6) / 1e6
    : primary.location[0]
  const lng = totalAddr > 0
    ? Math.round(((primary.location[1] * primary.n_addr + secondary.location[1] * secondary.n_addr) / totalAddr) * 1e6) / 1e6
    : primary.location[1]

  return {
    ...primary,
    name_alt: [...alt].sort(),
    locality,
    region,
    postcodes,
    location: [lat, lng],
    bbox: [
      Math.min(primary.bbox[0], secondary.bbox[0]),
      Math.min(primary.bbox[1], secondary.bbox[1]),
      Math.max(primary.bbox[2], secondary.bbox[2]),
      Math.max(primary.bbox[3], secondary.bbox[3]),
    ],
    importance: Math.max(primary.importance, secondary.importance),
    n_addr: totalAddr,
    ...(Object.keys(names).length > 0 ? { d_names: names } : {}),
  }
}

/** The everyday word for a street in each language, in canonical form: `Wellington Street` is `rue Wellington`, never `place Wellington`. */
const ORDINARY_TYPES: ReadonlySet<string> = new Set(['st', 'rue', 'str', 'calle', 'via', 'gata'])

/** A canonical name's type and the words that tell it apart, without the small ones. */
function nameParts(name: string, profile: CountryProfile): { type: string, core: string } {
  const links = linkWordsOf(profile.languages)
  const canonicals = new Set(profile.streetTypes.values())
  const words = name.split(' ')
  const at = canonicals.has(words[0]!) ? 0 : canonicals.has(words[words.length - 1]!) ? words.length - 1 : -1
  return {
    type: at < 0 ? '' : words[at]!,
    core: words.filter((word, i) => i !== at && !links.has(word)).join(' '),
  }
}

/** Whether two names differ only in the language of their type and small words: `Calle de Balmes` and `Carrer Balmes`. */
function sameNameInTwoLanguages(a: string, b: string, profile: CountryProfile): boolean {
  const x = nameParts(a, profile)
  const y = nameParts(b, profile)
  return x.core !== '' && x.core === y.core
    && (x.type === y.type || (ORDINARY_TYPES.has(x.type) && ORDINARY_TYPES.has(y.type)))
}

/** How far two boxes may differ on each side to be the same ground, in degrees (about 10 m). */
const SAME_EXTENT_DEG = 0.0001
/** The fewest houses on either side for the ground to say anything: two houses on a corner share it. */
const SAME_EXTENT_MIN_HOUSES = 5

/**
 * Whether two documents cover the same ground, house for house: a register
 * that writes a street twice, once per language, gives both the same houses.
 * That is what tells `Rue Neuve` and `Nieuwstraat` from two streets that cross.
 */
function sameExtent(a: StreetImportDocument, b: StreetImportDocument): boolean {
  const [fewer, more] = a.n_addr < b.n_addr ? [a.n_addr, b.n_addr] : [b.n_addr, a.n_addr]
  return fewer >= SAME_EXTENT_MIN_HOUSES && fewer * 10 >= more * 9
    && a.bbox.every((side, i) => Math.abs(side - b.bbox[i]!) <= SAME_EXTENT_DEG)
}

export interface BilingualMergeResult {
  documents: StreetImportDocument[]
  mergedCount: number
  /** Maps merged secondary document id -> surviving primary document id. */
  redirects: Map<string, string>
}

/**
 * Merge street documents in bilingual countries that represent the same physical
 * street recorded under two official-language names (#149): one lists the
 * other's name, the names differ only in language, or both have the same houses.
 */
export function mergeBilingualStreets(docs: readonly StreetImportDocument[], maxDistanceMeters = 120): BilingualMergeResult {
  const redirects = new Map<string, string>()
  if (docs.length < 2)
    return { documents: [...docs], mergedCount: 0, redirects }

  // Index by ~220 m grid cell per country so matching is near-linear.
  const GRID_DEG = 0.002
  const buckets = new Map<string, number[]>()
  const working = docs.map(d => ({ ...d }))
  const alive = new Uint8Array(working.length).fill(1)

  for (let i = 0; i < working.length; i++) {
    const doc = working[i]!
    if (doc.kind && doc.kind !== 'street') continue
    const profile = profileFor(doc.country)
    if (!profile || profile.languages.length <= 1) continue
    const gx = Math.floor(doc.location[1] / GRID_DEG)
    const gy = Math.floor(doc.location[0] / GRID_DEG)
    const key = `${doc.country}:${gx}:${gy}`
    let list = buckets.get(key)
    if (!list) {
      list = []
      buckets.set(key, list)
    }
    list.push(i)
  }

  let mergedCount = 0
  for (let i = 0; i < working.length; i++) {
    if (!alive[i]) continue
    const a = working[i]!
    if (a.kind && a.kind !== 'street') continue
    const profile = profileFor(a.country)
    if (!profile || profile.languages.length <= 1) continue
    const gx = Math.floor(a.location[1] / GRID_DEG)
    const gy = Math.floor(a.location[0] / GRID_DEG)
    const langA = detectStreetLanguage(a.d_street, profile)

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const candidates = buckets.get(`${a.country}:${gx + dx}:${gy + dy}`)
        if (!candidates) continue
        for (const j of candidates) {
          if (j <= i || !alive[j]) continue
          const b = working[j]!
          if (a.d_street.toLowerCase() === b.d_street.toLowerCase()) continue
          const dist = haversineMeters({ lat: a.location[0], lng: a.location[1] }, { lat: b.location[0], lng: b.location[1] })
          if (dist > maxDistanceMeters || !bboxesOverlapOrNear(a.bbox, b.bbox)) continue
          if (!shareAny(a.postcodes, b.postcodes)) continue

          const langB = detectStreetLanguage(b.d_street, profile)
          const distinctLanguages = Boolean(langA && langB && langA !== langB)
          const mutualAlt = a.name_alt.includes(b.name) || b.name_alt.includes(a.name)
          // Being near and in another language is not enough: Barcelona's Calle
          // Mallorca crosses Avinguda Diagonal, and was filed under it.
          if (!mutualAlt && !(distinctLanguages && (sameNameInTwoLanguages(a.name, b.name, profile) || sameExtent(a, b)))) continue

          // Keep the street with more addresses (tie-break: smaller id) as the surviving document.
          const aWins = a.n_addr > b.n_addr || (a.n_addr === b.n_addr && BigInt(a.id) < BigInt(b.id))
          if (aWins) {
            working[i] = mergeTwoBilingualDocs(working[i]!, b, profile)
            alive[j] = 0
            redirects.set(b.id, working[i]!.id)
          }
          else {
            working[j] = mergeTwoBilingualDocs(b, working[i]!, profile)
            alive[i] = 0
            redirects.set(a.id, working[j]!.id)
          }
          mergedCount++
          if (!alive[i]) break
        }
        if (!alive[i]) break
      }
      if (!alive[i]) break
    }
  }

  return {
    documents: working.filter((_, idx) => alive[idx] === 1),
    mergedCount,
    redirects,
  }
}

/** Attach language-keyed alternate display names to a place document (#149). */
export function attachPlaceLanguageNames(
  doc: StreetImportDocument,
  namesByLanguage: Readonly<Record<string, string>> | undefined,
  profile: CountryProfile | undefined,
): StreetImportDocument {
  if (!namesByLanguage)
    return doc
  const allowed = profile ? new Set<string>(profile.languages) : null
  const dNames: LanguageDisplayMap = { ...(doc.d_names ?? {}) }
  const alt = new Set<string>(doc.name_alt)
  const locality = new Set<string>(doc.locality)

  for (const [rawLang, rawName] of Object.entries(namesByLanguage)) {
    const lang = foldText(rawLang).split(' ')[0] ?? ''
    const display = rawName.trim()
    if (!lang || !display) continue
    if (allowed && !allowed.has(lang)) continue
    dNames[lang] = { ...dNames[lang], locality: display }
    for (const form of nameForms(display, profile)) {
      if (form && form !== doc.name) alt.add(form)
      if (form) locality.add(form)
    }
  }

  return {
    ...doc,
    name_alt: [...alt].sort(),
    locality: [...locality],
    ...(Object.keys(dNames).length > 0 ? { d_names: dNames } : {}),
  }
}
