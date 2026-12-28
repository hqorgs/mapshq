/**
 * The country-profile registry (#32): one profile per launch country.
 *
 * Order matters where a language is spoken in several countries: when a
 * query only reveals its language, the first profile that speaks it as its
 * canonical language is preferred (#48).
 */

import type { CountryProfile } from '../CountryProfile'
import at from './at'
import be from './be'
import bg from './bg'
import ca from './ca'
import ch from './ch'
import cy from './cy'
import cz from './cz'
import de from './de'
import dk from './dk'
import ee from './ee'
import es from './es'
import fi from './fi'
import fo from './fo'
import fr from './fr'
import gb from './gb'
import gl from './gl'
import gr from './gr'
import hr from './hr'
import hu from './hu'
import ie from './ie'
import is from './is'
import it from './it'
import li from './li'
import lt from './lt'
import lu from './lu'
import lv from './lv'
import mt from './mt'
import mx from './mx'
import nl from './nl'
import no from './no'
import ph from './ph'
import pl from './pl'
import pt from './pt'
import ro from './ro'
import rs from './rs'
import se from './se'
import si from './si'
import sk from './sk'
import us from './us'

export const PROFILES: readonly CountryProfile[] = [
  // North America
  us,
  ca,
  mx,
  gl,
  // Europe, larger address bases first
  de,
  fr,
  gb,
  it,
  es,
  pl,
  nl,
  ro,
  pt,
  gr,
  cz,
  hu,
  se,
  be,
  at,
  ch,
  dk,
  fi,
  sk,
  no,
  ie,
  hr,
  rs,
  lt,
  si,
  lv,
  ee,
  lu,
  is,
  fo,
  li,
  // Towns only (ADR 0003, decision 6)
  bg,
  cy,
  mt,
  // Asia-Pacific (#406)
  ph,
]

/** Launch country codes, upper case, in registry order. */
export const PROFILE_COUNTRIES: readonly string[] = PROFILES.map(p => p.code)

const BY_CODE: ReadonlyMap<string, CountryProfile> = new Map(PROFILES.map(p => [p.code, p]))

/** The profile for a country code (any case), or undefined outside the launch set. */
export function profileFor(country: string): CountryProfile | undefined {
  return BY_CODE.get(country.toUpperCase())
}
