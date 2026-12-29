/**
 * Towns typed with more of their name than the register has (#337): people
 * write `Bernau bei Berlin`, `Kempten im Allgäu` and `Frankenberg/Sachsen`,
 * the registers Bernau, Kempten (Allgäu) and Frankenberg.
 */

import type { StreetDocument } from './StreetIndex'
import { foldText } from './normalize'
import { profileFor } from './profiles'
import { isTownArticle, saysWhereTownLies } from './profiles/languages'
import { ownTowns } from './StreetIndex'

/** Words before the town's site, at least: a street's name or its type, and the town. */
const MIN_WORDS_BEFORE = 2

export interface ShorterTown {
  /** The query's text up to the town's own name. */
  text: string
  /** What was typed after it: `bei berlin`, `sachsen`. Empty when only its small words are left out of `text`. */
  site: readonly string[]
  /** `site` is the name of a state: `hessen`. */
  region?: true
}

/** The names of the state a street is in, folded; empty when its record has none. */
export function regionsOf({ region, display, country }: { region?: readonly string[], display?: { region?: string }, country?: string }): string[] {
  const known = country ? profileFor(country)?.regionNames : undefined
  // By its code too: `sn` is Sachsen, also where nothing is shown of it.
  const codes = new Set([display?.region, ...region ?? []].flatMap(code => code ? [code.toUpperCase()] : []))
  return [...region ?? [], ...[...codes].flatMap(code => known?.[code] ?? []).map(name => foldText(name))]
}

/** The text with less of its town's name, the likeliest first; empty when nothing in it says where a town lies. */
export function shorterTowns(text: string, country: string): ShorterTown[] {
  const profile = profileFor(country)
  if (!profile)
    return []
  const words = text.split(' ')
  const at = words.findLastIndex((word, i) => i >= MIN_WORDS_BEFORE && i < words.length - 1 && saysWhereTownLies(word, profile.languages))
  if (at >= 0) {
    const telling = words.filter((word, i) => i < at || !(saysWhereTownLies(word, profile.languages) || isTownArticle(word, profile.languages)))
    return [{ text: words.slice(0, at).join(' '), site: words.slice(at) }, { text: telling.join(' '), site: [] }]
  }
  const region = Object.values(profile.regionNames).flat().map(name => foldText(name)).filter(name => text.endsWith(` ${name}`)).sort((a, b) => b.length - a.length)[0]
  const rest = region ? text.slice(0, -region.length - 1) : ''
  return region && rest.split(' ').length > MIN_WORDS_BEFORE - 1 ? [{ text: rest, site: region.split(' '), region: true }] : []
}

/**
 * The ends of `words` that may be all of a town's name, the longest first:
 * `kempten im allgau`, `kempten allgau` and `kempten`, where the last words
 * alone, `im allgau`, are another town's (Wangen). Empty when nothing says
 * where the town lies. A street's type is no town by itself: `rue de lattre
 * nancy` is not in Rue.
 */
export function wholeTowns(words: readonly string[], country: string): string[] {
  const { languages = [], streetTypes } = profileFor(country) ?? {}
  const at = words.findLastIndex((word, i) => i > 0 && i < words.length - 1 && saysWhereTownLies(word, languages))
  if (at < 0)
    return []
  const site = words.slice(at)
  const telling = site.filter(word => !(saysWhereTownLies(word, languages) || isTownArticle(word, languages)))
  // `bad neustadt an der saale` is two words before it.
  const names = [2, 1].filter(n => n <= at).map(n => words.slice(at - n, at))
  return [...names.map(name => [...name, ...site]), ...names.map(name => [...name, ...telling]), ...names.filter(name => !streetTypes?.has(name.at(-1)!))].map(name => name.join(' '))
}

/**
 * Whether `town` has the end of `words` that says where a town lies, and not
 * the town's name before it: Neumarkt in der Oberpfalz is not the town of
 * `marktplatz 1 weiden in der oberpfalz` (#446), and neither is Auerbach,
 * which is called Auerbach/Oberpfalz too.
 */
export function isOtherTownThere(town: string, words: readonly string[], country: string): boolean {
  const languages = profileFor(country)?.languages ?? []
  const at = words.findLastIndex((word, i) => i > 0 && i < words.length - 1 && saysWhereTownLies(word, languages))
  if (at <= 0)
    return false
  const telling = (all: readonly string[]): string[] => all.filter(word => !saysWhereTownLies(word, languages) && !isTownArticle(word, languages))
  const site = telling(words.slice(at)).join(' ')
  const own = telling(town.split(' ')).join(' ')
  // La Rochelle begins with such a word, and has no other name before it.
  return !!site && ` ${own}`.includes(` ${site}`) && !own.startsWith(site) && !town.split(' ').includes(words[at - 1]!)
}

/** Whether `short` stands for `word`: its first letter, and the others in their order (`opf` for `oberpfalz`). */
function abbreviates(short: string, word: string): boolean {
  if (short[0] !== word[0])
    return false
  let at = 0
  for (const letter of word) {
    if (letter === short[at])
      at++
  }
  return at === short.length
}

/**
 * Whether a street lies in the town `shorter.text` ends with. The register may
 * have the rest shortened, `Weiden i.d. OPf.`, but nothing else after the name:
 * Neustadt an der Weinstraße is not Neustadt an der Aisch.
 */
export function isInShorterTown(doc: Pick<StreetDocument, 'kind' | 'locality' | 'country' | 'display'> & Partial<Pick<StreetDocument, 'region'>>, { text, site, region }: ShorterTown): boolean {
  if (!site.length)
    return true
  // Frankfurt in Hessen is not the one in Brandenburg, whose name is no longer there (#330).
  const regions = region ? regionsOf(doc) : []
  const inRegion = regions.includes(site.join(' '))
  if (regions.length && !inRegion)
    return false
  const languages = profileFor(doc.country)?.languages ?? []
  return doc.kind === 'street' && ownTowns(doc).some((town) => {
    const parts = town.split(' ')
    for (let n = parts.length; n > 0; n--) {
      if (!text.endsWith(` ${parts.slice(0, n).join(' ')}`))
        continue
      const rest = parts.slice(n)
      if (inRegion && rest[0] && saysWhereTownLies(rest[0], languages))
        return true
      let from = 0
      return rest.every((part) => {
        const next = site.findIndex((word, i) => i >= from && abbreviates(part, word))
        from = next + 1
        return next >= 0
      })
    }
    return false
  })
}
