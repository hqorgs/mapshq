/**
 * Houses with a name in place of a number (#293): in the Estonian and Latvian
 * countryside an address is `Tohvri, Laeva küla` or `Ezermalas, Stopiņu pag.`,
 * a third of all addresses there. The registers have the name as the house
 * number of a village without streets, so the query is also read as a name and
 * a village: the village is searched, and the name looked up in it.
 */

import type { Hypothesis, HypothesisContext } from './hypotheses'
import { foldWords } from '../normalize'
import { profileFor } from '../profiles'
import { buildHypotheses } from './hypotheses'

/** The longest house name tried where no comma ends it: `Vana Tohvri Laeva küla`. */
const MAX_NAME_WORDS = 2

/** A name is no number and no abbreviation. */
function isHouseName(text: string): boolean {
  return /^\P{N}/u.test(text) && /\p{L}{3}/u.test(text)
}

/** The ways to take a query apart into a house's name and where it is, the name in front first. */
function splits(q: string): Array<{ name: string, village: string, nameLast?: true }> {
  const parts = q.split(',').map(part => part.trim()).filter(Boolean)
  if (parts.length > 1) {
    const front = { name: parts[0]!, village: parts.slice(1).join(', ') }
    // `Laeva küla, Tohvri`, with a postcode after it or not.
    const places = parts.filter(part => !/\d{4}/.test(part))
    return places.length === 2 ? [front, { name: places[1]!, village: parts.filter(part => part !== places[1]).join(', '), nameLast: true }] : [front]
  }
  const words = q.split(/\s+/)
  const out: ReturnType<typeof splits> = []
  for (let n = 1; n <= MAX_NAME_WORDS && n < words.length; n++) {
    out.push({ name: words.slice(0, n).join(' '), village: words.slice(n).join(' ') })
    out.push({ name: words.slice(-n).join(' '), village: words.slice(0, -n).join(' '), nameLast: true })
  }
  return out
}

/**
 * The query read as a house's name in a village, in a country that has them
 * (`CountryProfile.namedHouses`). None when it names a street or a number.
 * Such a reading answers only with the house of that name.
 */
export function namedHouses(q: string, reading: Hypothesis | undefined, context: HypothesisContext): Hypothesis[] {
  const profile = reading && profileFor(reading.country)
  if (!reading || !profile?.namedHouses || foldWords(q).some(word => profile.streetTypes.has(word)))
    return []
  if (reading.houseNumber && !q.includes(','))
    return []
  return splits(q.trim()).filter(({ name }) => isHouseName(name)).flatMap(({ name, village, nameLast }) => {
    // With the name last, or a space after it, the village is typed in full.
    const [place] = buildHypotheses(nameLast || /[\s,]$/.test(q) ? `${village} ` : village, { ...context, countries: [profile.code] })
    if (!place || place.houseNumber || !place.search.text)
      return []
    return [{ ...place, reason: 'named-house' as const, houseNumber: { number: '', suffix: name }, search: { ...place.search, kinds: ['street' as const], dropTokens: false } }]
  })
}
