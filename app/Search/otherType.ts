/**
 * The street of a name where it was typed to be, whatever its type (#371, #363).
 *
 * People write `2800 Broadway St, Mt Vernon 62864` for a street the register
 * calls Broadway, and `Rúa Juan Florez 28, 15004 A Coruña` for a Calle. No
 * street has all the words then, and the engine leaves out the last ones: the
 * town. The postcode or the town says where the street is, so its name alone is
 * enough to find it there.
 */

import type { CountryProfile } from './CountryProfile'
import type { StreetDocument } from './StreetIndex'
import { isBeforeFamilyName } from './givenNames'
import { profileFor } from './profiles'
import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import { tellingWords } from './rank'

const DIRECTIONS: ReadonlySet<string> = new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS))

const directionsOf = (words: readonly string[]): string[] => words.filter(word => DIRECTIONS.has(word))

/** Least letters of a town after the type to look there: `il` alone is a state. */
const MIN_TOWN = 3

/** Least letters of a name to look for it alone. */
const MIN_NAME = 3

/** Words for a part of a town, which Italian addresses open with where the register has a street: `Località Fontanelle`. */
const AREA_WORDS: ReadonlySet<string> = new Set(['localita', 'frazione'])

type Named = Pick<StreetDocument, 'name' | 'name_alt' | 'postcodes' | 'country' | 'locality' | 'region'>

export interface OtherType {
  /** What to search for: the name with the postcode, or with the town. */
  text: string
  /** How many words typed the street does without, its type and direction; undefined where it is another street. */
  lacks: (street: Named) => number | undefined
}

/** The fewest words of `typed` that a name of the street does without, among those that `fit`. */
function fewest(street: Named, typed: readonly string[], fits: (own: string[]) => boolean): number | undefined {
  const lacking = [street.name, ...(street.name_alt ?? [])].map(name => name.split(' ')).filter(fits)
    .map(own => typed.filter(word => !own.includes(word)).length)
  return lacking.length ? Math.min(...lacking) : undefined
}

/**
 * How else to look for the street in `words`, a query's text with its postcode.
 * None where nothing says which words are the street's: English writes the type
 * last, and elsewhere the postcode stands between the street and the town.
 */
export function otherTypes(words: readonly string[], postcode: string | undefined, country: string): OtherType[] {
  const profile = profileFor(country)
  if (!profile)
    return []
  return profile.languages[0] === 'en' ? afterName(words.filter(word => word !== postcode), postcode, profile) : beforePostcode(words, postcode, profile)
}

/** Most words a trailing town name may have when no postcode separates it from the street. */
const MAX_TOWN_WORDS = 4

/**
 * The same without a postcode, where `towns` are localities already seen on
 * candidate streets (#363): `Via Carlo Alberto 133 Canicattì` matches `Via
 * Generale Carlo Alberto Dalla Chiesa` in `canicatti`, which lacks house 133,
 * while `Viale Carlo Alberto` in `canicatti` has it.
 */
export function otherTypesInTown(words: readonly string[], country: string, towns: ReadonlySet<string>): OtherType[] {
  const profile = profileFor(country)
  if (!profile || profile.languages[0] === 'en' || !towns.size)
    return []
  const { code, streetTypes } = profile
  const nameOf = (street: readonly string[]): string[] => tellingWords(street, code).filter(word => !AREA_WORDS.has(word))
  const out: OtherType[] = []
  for (let n = 1; n <= Math.min(MAX_TOWN_WORDS, words.length - 2); n++) {
    const town = words.slice(-n).join(' ')
    if (town.length < MIN_TOWN || !towns.has(town))
      continue
    const typed = words.slice(0, -n)
    if (!typed.some(word => streetTypes.has(word) || AREA_WORDS.has(word)))
      continue
    const name = nameOf(typed).join(' ')
    if (name.length < MIN_NAME || !/\p{L}/u.test(name))
      continue
    const isThere = ({ locality, region }: Named): boolean => locality.includes(town) || !!region?.includes(town)
    out.push({
      text: `${name} ${town}`,
      lacks: (street: Named) => isThere(street) ? fewest(street, typed, own => nameOf(own).join(' ') === name) : undefined,
    })
  }
  return out
}

/** `broadway st mt vernon il`: the name ends at the type. */
function afterName(words: readonly string[], postcode: string | undefined, { code, streetTypes }: CountryProfile): OtherType[] {
  const nameOf = (street: readonly string[]): string => tellingWords(street.filter(word => !DIRECTIONS.has(word)), code).join(' ')
  const end = words.findIndex((word, i) => streetTypes.has(word) && !!nameOf(words.slice(0, i)))
  if (end < 0)
    return []
  const typed = words.slice(0, end + 1)
  const town = words.slice(end + 1)
  // A route number after `hwy` / `rd` / `rte` (`state hwy 32 ste genevieve`) is part of the road, never a town (#411).
  if (town[0] && /^\d/.test(town[0]))
    return []
  const name = nameOf(typed)
  // Also behind the type: `Pennsylvania St SE`.
  const direction = directionsOf(DIRECTIONS.has(town[0]!) ? [...typed, town[0]!] : typed).join(' ')
  // `N Main St` is not `S Main St`, but may be written without its direction.
  const lacks = (street: Named): number | undefined => fewest(street, typed, (own) => {
    const itsDirection = directionsOf(own).join(' ')
    return nameOf(own) === name && !(direction && itsDirection && direction !== itsDirection)
  })
  return [
    ...(postcode ? [{ text: `${name} ${postcode}`, lacks: (street: Named) => street.postcodes?.includes(postcode) ? lacks(street) : undefined }] : []),
    // The street has the name and nothing else, so the engine finds the other words in its town and region.
    ...(town.some(word => word.length >= MIN_TOWN && !DIRECTIONS.has(word)) ? [{ text: `${name} ${town.join(' ')}`, lacks }] : []),
  ]
}

/** `rua juan florez 15004 a coruna`: the name ends at the postcode. Without the small words, and maybe without the first name or title. */
function beforePostcode(words: readonly string[], postcode: string | undefined, { code, languages }: CountryProfile): OtherType[] {
  const end = postcode ? words.indexOf(postcode) : -1
  const typed = words.slice(0, Math.max(0, end))
  const nameOf = (street: readonly string[]): string[] => tellingWords(street, code).filter(word => !AREA_WORDS.has(word))
  const telling = nameOf(typed)
  const name = telling.join(' ')
  if (name.length < MIN_NAME || !/\p{L}/u.test(name))
    return []
  const first = telling.findIndex(word => !isBeforeFamilyName(word, languages))
  const family = telling.slice(Math.max(0, first)).join(' ')
  // `Hauptstraße 5, 10827 München`: the postcode is Berlin's, so one of the two is wrong.
  const town = tellingWords(words.slice(end + 1), code)
  const isThere = ({ postcodes, locality, region }: Named): boolean => !!postcodes?.includes(postcode!)
    && (!town.length || [...locality, ...(region ?? [])].some(name => name.split(' ').some(word => word.length >= MIN_TOWN && town.some(typed => word.startsWith(typed)))))
  return [...new Set([name, family])].map(text => ({
    text: `${text} ${postcode}`,
    lacks: (street: Named) => isThere(street) ? fewest(street, typed, own => nameOf(own).join(' ') === text) : undefined,
  }))
}
