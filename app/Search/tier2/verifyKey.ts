/**
 * The address verification key (#141): a full postcode and a canonical street
 * name, which the Tier 2 `street_key` table maps to street ids.
 *
 * One function for both sides: the store builder keys every address it
 * writes with it, and `POST /v1/verify` keys the address it is asked about
 * with it, so `Hauptstr.` asked about finds `Hauptstraße` written, and
 * `SW1A2AA` finds `SW1A 2AA`.
 */

import { canonicalPostcode } from '../../Data/PostcodePatterns'
import { canonicalStreet, withoutOpeningType } from '../CountryProfile'
import { foldText } from '../normalize'
import { numberedForms } from '../numberedStreets'
import { profileFor } from '../profiles'

export interface VerifyKey {
  /** The full postcode, compact and lower case, any country prefix dropped (`sw1a2aa`, `20500`). */
  postcode: string
  /** The street's canonical name, the Tier 1 `name` form (`pennsylvania ave nw`). */
  name: string
}

/** The key for a street and postcode, or null when the postcode is not a full postcode of the country or the street has no name. */
export function verifyKeyOf(country: string, postcode: string | null | undefined, street: string | null | undefined): VerifyKey | null {
  const code = canonicalPostcode(country, String(postcode ?? '').replace(/[^0-9a-z]/gi, ''))
  if (!code) return null
  const raw = String(street ?? '').trim()
  if (!raw) return null
  const profile = profileFor(country)
  const name = profile ? canonicalStreet(raw, profile).name : foldText(raw)
  return name ? { postcode: code, name } : null
}

/**
 * Every key the store files an address under: its own, and for a numbered
 * street one per spelling (`5 Avenue` is also asked about as `5th Avenue` and
 * `Fifth Avenue`, #239), and for one registered with `ulica` in front its name
 * alone (#287).
 */
export function verifyKeysOf(country: string, postcode: string | null | undefined, street: string | null | undefined): VerifyKey[] {
  const key = verifyKeyOf(country, postcode, street)
  const profile = profileFor(country)
  if (!key || !profile)
    return key ? [key] : []
  const short = withoutOpeningType(key.name, profile)
  return [key, ...[...short ? [short] : [], ...numberedForms(key.name, profile)].map(name => ({ postcode: key.postcode, name }))]
}
