/**
 * The street of a name where it was typed to be, whatever its type (#371).
 *
 * People write `2800 Broadway St, Mt Vernon 62864` for a street the register
 * calls Broadway, and `5919 Bicentennial St` for a Drive. No street has all the
 * words then, and the engine leaves out the last ones: the town. The postcode
 * or the town says where the street is, so its name alone is enough to find it.
 */

import type { StreetDocument } from './StreetIndex'
import { profileFor } from './profiles'
import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import { tellingWords } from './rank'

const DIRECTIONS: ReadonlySet<string> = new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS))

const directionsOf = (words: readonly string[]): string[] => words.filter(word => DIRECTIONS.has(word))

/** Least letters of a town after the type to look there: `il` alone is a state. */
const MIN_TOWN = 3

export interface OtherType {
  /** What to search for: the name with the postcode, or with the town. */
  text: string
  /** How many words typed the street does without, its type and direction; undefined where it is another street. */
  lacks: (street: Pick<StreetDocument, 'name' | 'name_alt' | 'postcodes' | 'country'>) => number | undefined
}

/**
 * The name in `words` (a query without its postcode), which ends at the type:
 * so only for English, which writes the type last. None without a type, where
 * nothing says which words are the town's.
 */
export function otherTypes(words: readonly string[], postcode: string | undefined, country: string): OtherType[] {
  const profile = profileFor(country)
  if (profile?.languages[0] !== 'en')
    return []
  const nameOf = (street: readonly string[]): string => tellingWords(street.filter(word => !DIRECTIONS.has(word)), country).join(' ')
  const end = words.findIndex((word, i) => profile.streetTypes.has(word) && !!nameOf(words.slice(0, i)))
  if (end < 0)
    return []
  const typed = words.slice(0, end + 1)
  const town = words.slice(end + 1)
  const name = nameOf(typed)
  // Also behind the type: `Pennsylvania St SE`.
  const direction = directionsOf(DIRECTIONS.has(town[0]!) ? [...typed, town[0]!] : typed)
  const lacks: OtherType['lacks'] = (street) => {
    const lacking = [street.name, ...(street.name_alt ?? [])].flatMap((text) => {
      const own = text.split(' ')
      const itsDirection = directionsOf(own)
      // `N Main St` is not `S Main St`, but may be written without its direction.
      const other = !!direction.length && !!itsDirection.length && direction.join(' ') !== itsDirection.join(' ')
      return other || nameOf(own) !== name ? [] : [typed.filter(word => !own.includes(word)).length]
    })
    return lacking.length ? Math.min(...lacking) : undefined
  }
  return [
    ...(postcode ? [{ text: `${name} ${postcode}`, lacks: (street: Parameters<typeof lacks>[0]) => street.postcodes?.includes(postcode) ? lacks(street) : undefined }] : []),
    // The street has the name and nothing else, so the engine finds the other words in its town and region.
    ...(town.some(word => word.length >= MIN_TOWN && !DIRECTIONS.has(word)) ? [{ text: `${name} ${town.join(' ')}`, lacks }] : []),
  ]
}
