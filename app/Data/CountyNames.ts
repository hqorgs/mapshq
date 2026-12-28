/**
 * The county, province or municipality a place is told by (#356).
 *
 * GeoNames' first level is not what people write in every country: a village of
 * Devon is in `England`, one of Waterford in `Munster`, one of Viterbo in
 * `Lazio`. With the villages in the index a name alone rarely settles it (France
 * has 47 of `Saint-Jean`), so a place also answers to its second level in the
 * countries where that is the one written after its name.
 */

import type { Division } from './Divisions'
import type { PlaceNames } from './PlaceNames'
import { foldText } from '../Search/normalize'

/**
 * Countries whose second level is written with a village. Not those whose first
 * level is (US states, German Länder, Swiss cantons, Hungarian counties), nor
 * Poland, whose second level is an adjective (`powiat grójecki`).
 */
const TOLD_BY_SECOND: ReadonlySet<string> = new Set(['BE', 'BG', 'CZ', 'DK', 'EE', 'ES', 'FR', 'GB', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MX', 'NL', 'NO', 'PH', 'PT', 'RO', 'SE', 'SK'])

/** GeoNames splits Metro Manila (NCR) into four administrative districts that nobody writes in addresses (#406). */
const PH_NCR_DISTRICTS = /^(?:(?:capital|(?:eastern|northern|southern) manila) district|metro(?:politan)? manila|national capital region)$/i

/** The word for the division itself, before or after its name, folded. */
const BEFORE = /^(?:(?:metropolitan )?(?:city|borough|town|county|province|municipality) of(?: the)? |county |co |provincia (?:di |de |del |della |dell )?|province (?:de |du |des |d )?|provincie |gemeente |departement (?:de |du |des |d )?|okres |mesto |grad |opcina |obshtina |comuna |oras |municipiul |nomos |nomarchia )/
const AFTER = / (?:county borough|city and county council|county|city|kommune?|municipality|vald|linn|pagasts|novads|rajonas|obshtina|opcina)$/

/** `County Waterford` as `waterford`. */
const bare = (folded: string): string => folded.replace(BEFORE, '').replace(AFTER, '').trim()

export interface County {
  /** What the query can say, folded: `waterford`, `county waterford`, `co waterford`. */
  names: string[]
  /** The name to show instead of the first level, where nobody writes that one. */
  shown?: string
}

/** How a place of `division` is told, or undefined where its first level does. */
export function countyOf(division: Pick<Division, 'name' | 'country'>, names?: PlaceNames): County | undefined {
  if (!TOLD_BY_SECOND.has(division.country))
    return undefined
  if (division.country === 'PH' && PH_NCR_DISTRICTS.test(division.name.trim()))
    return { names: ['metro manila', 'ncr'], shown: 'Metro Manila' }
  const folded = [division.name, ...(names?.names ?? [])].map(name => foldText(name)).filter(Boolean)
  const own = folded.map(bare).filter(name => name.length > 1)
  // `Kungälvs Kommun`: Swedish puts the municipality in the genitive.
  const nominative = division.country === 'SE' ? own.filter(name => /[^s]s$/.test(name)).map(name => name.slice(0, -1)) : []
  const irish = division.country === 'IE' ? own.flatMap(name => [`county ${name}`, `co ${name}`]) : []
  const all = [...new Set([...own, ...nominative, ...irish])]
  if (!all.length)
    return undefined
  // An Irish address names the county, and a Philippine address names the province, never the GeoNames region.
  const english = names?.display.en ?? division.name
  const shown = division.country === 'IE'
    ? english.replace(/^(?:County|Co\.?) | (?:County|City|City and County Council)$/g, '')
    : division.country === 'PH'
      ? english.replace(/^(?:Province|City) of /i, '')
      : undefined
  return { names: all, ...(shown ? { shown } : {}) }
}
