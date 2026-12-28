/**
 * Houses with a name in place of a number (#293): in the Estonian and Latvian
 * countryside an address is `Tohvri, Laeva küla` or `Ezermalas, Stopiņu pag.`,
 * a third of all addresses there. The registers have the name as the house
 * number of a village without streets, so the query is also read as a name and
 * a village: the village is searched by its name, and the house looked up in it.
 */

import type { StreetDocument, StreetHit } from '../StreetIndex'
import type { Hypothesis, HypothesisContext } from './hypotheses'
import { wholeTowns } from '../longerTowns'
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
    const read = (text: string): Hypothesis | undefined => buildHypotheses(text, { ...context, countries: [profile.code] })[0]
    // With the name last, or a space after it, the village is typed in full.
    const whole = nameLast || /[\s,]$/.test(q)
    const place = read(whole ? `${village} ` : village)
    // The village by its own name: every street of a parish matches the parish's (`Stopiņu pag.`).
    const [own, ...around] = village.split(',')
    const near = read(whole || around.length ? `${own} ` : own!)
    const text = near?.search.text.split(' ').filter(word => word !== near.postcodeWord).join(' ')
    if (!place || !near || !text || near.houseNumber)
      return []
    return [{ ...place, reason: 'named-house' as const, houseNumber: { number: '', suffix: name }, search: { ...near.search, text, kinds: ['street' as const], fields: ['name' as const, 'name_alt' as const], dropTokens: false } }]
  })
}

/** Whether a reading answers only with the house it names, and with nothing where there is none. */
export const isOnlyHouse = ({ reason }: Hypothesis): boolean => reason === 'named-house' || reason === 'village-house'

/** Most words of a village's name after the street typed: `dolna streda`. */
const MAX_VILLAGE_WORDS = 3

/**
 * The same number in the village a query ends in, for one whose street no
 * register has (#403): in Slovakia people write `Hlavná 149, Tešedíkovo` where
 * the houses of the village are numbered through and have no street. `words`
 * are those of the street and the village; the longest name comes first.
 */
export function villageHouses(words: readonly string[], reading: Hypothesis): Hypothesis[] {
  if (!reading.houseNumber?.number || words.length < 2)
    return []
  const tails = Array.from({ length: Math.min(MAX_VILLAGE_WORDS, words.length - 1) }, (_, n) => words.slice(-n - 1).join(' ')).toReversed()
  return [...new Set([...wholeTowns(words, reading.country), ...tails])].filter(village => !/^\d/.test(village)).map(village => ({
    ...reading,
    reason: 'village-house' as const,
    words: [village, ...(reading.postcodeWord ? [reading.postcodeWord] : [])].join(' '),
    search: { ...reading.search, text: village, town: village, countries: [reading.country], kinds: ['street' as const], fields: ['name' as const], prefix: false, typos: false, dropTokens: false },
  }))
}

/** Whether a record is a village whose houses have no street: it is called what its town is. */
export const isVillage = ({ kind, name, locality }: StreetDocument): boolean => kind === 'street' && locality[0] === name

/** Below a full text match by more than one of the bands the rank cuts it into (`RankWeights.buckets`). */
const ELSEWHERE = 0.75

/**
 * The villages found for such a reading, scored for when the house is in one:
 * then every word typed is in the address. Several villages have one name, so
 * one in the municipality, region or postcode typed after it goes first.
 */
export function villagesTyped(hits: readonly StreetHit[], reading: Hypothesis): StreetHit[] {
  const words = ` ${reading.words} `
  const isAround = ({ document }: StreetHit): boolean =>
    (!!reading.postcode && !!document.postcodes?.includes(reading.postcode))
    || [...(document.locality ?? []), ...(document.region ?? [])].some(place => place !== document.name && words.includes(` ${place} `))
  const anyAround = hits.some(isAround)
  return hits.map(hit => ({ ...hit, textScore: anyAround && !isAround(hit) ? ELSEWHERE : 1 }))
}
