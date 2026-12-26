/**
 * The street of a name at the postcode typed, whatever its type (#371).
 *
 * People write `2800 Broadway St, Mt Vernon 62864` for a street the register
 * calls Broadway, and `5919 Bicentennial St` for a Drive. No street has all the
 * words then, and the engine leaves out the last ones: the town. The postcode
 * says where the street is, so its name alone is enough to find it there.
 */

import type { StreetDocument } from './StreetIndex'
import { profileFor } from './profiles'
import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import { tellingWords } from './rank'

const DIRECTIONS: ReadonlySet<string> = new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS))

const directionsOf = (words: readonly string[]): string[] => words.filter(word => DIRECTIONS.has(word))

export interface NameAtPostcode {
  /** What to search for: the name and the postcode. */
  text: string
  /** How many words typed the street does without, its type and direction; undefined where it is another street. */
  lacks: (street: Pick<StreetDocument, 'name' | 'name_alt' | 'postcodes' | 'country'>) => number | undefined
}

/**
 * The name in `words` (a query without its postcode), which ends at the type:
 * so only for English, which writes the type last. Undefined without a type,
 * where nothing says which words are the town's.
 */
export function nameAtPostcode(words: readonly string[], postcode: string | undefined, country: string): NameAtPostcode | undefined {
  const profile = profileFor(country)
  if (!postcode || profile?.languages[0] !== 'en')
    return undefined
  const isType = (word: string): boolean => profile.streetTypes.has(word)
  const nameOf = (street: readonly string[]): string => tellingWords(street.filter(word => !DIRECTIONS.has(word)), country).join(' ')
  const end = words.findIndex((word, i) => isType(word) && !!nameOf(words.slice(0, i)))
  if (end < 0)
    return undefined
  const typed = words.slice(0, end + 1)
  const name = nameOf(typed)
  const direction = directionsOf(typed)
  return {
    text: `${name} ${postcode}`,
    lacks: (street) => {
      if (!street.postcodes?.includes(postcode))
        return undefined
      const lacking = [street.name, ...(street.name_alt ?? [])].flatMap((text) => {
        const own = text.split(' ')
        const itsDirection = directionsOf(own)
        // `N Main St` is not `S Main St`, but may be written without its direction.
        const other = !!direction.length && !!itsDirection.length && direction.join(' ') !== itsDirection.join(' ')
        return other || nameOf(own) !== name ? [] : [typed.filter(word => !own.includes(word)).length]
      })
      return lacking.length ? Math.min(...lacking) : undefined
    },
  }
}
