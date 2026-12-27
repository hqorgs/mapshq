/**
 * Streets, house numbers and towns from Ireland's valuation list (#381), licence row S86.
 *
 * Ireland's address file and its postcodes are sold, not open. Tailte Éireann
 * publishes the list of every property that pays commercial rates: 156,000
 * with an address and a point, renewed all the time (CC BY 4.0). Asked for are
 * the address lines and the point, one council at a time; no valuation, no use
 * and no Eircode, which has a licence of its own.
 *
 * The lines are written by hand: a unit, a company or a floor may come first,
 * and older ones have the valuer's own lot number instead of the house's:
 * `43.44/1 (LOCAL NO 26) TRIMGATE STREET, NAVAN, CO. MEATH` is 26 Trimgate
 * Street.
 */

import { foldText } from '../Search/normalize'
import { namesStreet, readBusinessLine } from './sources/business-streets'

export interface ValuationRow {
  Address1?: string | null
  Address2?: string | null
  Address3?: string | null
  Address4?: string | null
  Address5?: string | null
  Xitm?: number | null
  Yitm?: number | null
}

export interface ValuationAddress {
  street: string
  /** The house number; undefined where the line has none, or only a lot's. */
  number?: string
  /** The places behind the street, the nearest first: `Aughrim`, `Ballinasloe`. */
  places: string[]
}

/** The number on the door, beside the valuer's: `(LOCAL NO 26)`, `Local No. 4A`. */
const LOCAL_NUMBER = /\(?\s*\bLOCAL\s*NO\b\.?:?\s*(\d{1,4} ?[A-Z]?)\b\s*\)?/i
/** `Local No/Map Ref: 3.4a/1` says where the property is on the valuer's map, `(LOT NO: 37-40/2)` and `(Lot 83)` which lot it is. */
const MAP_REFERENCE = /\(?\s*\b(?:LOCAL\s*NO\s*\/\s*MAP\s*REF|MAP\s*REF|LOT(?:\s*NO)?)\b[.:]?\s*[^),;]*\)?/gi
/** Lots: `43.44/1`, `1AD`, `60B.61B`, `7AE`. */
const LOTS = /^(?:\d+[A-Z]*(?:[./]\d*[A-Z]*)+|\d+[A-Z]{2,3})\s+(?=\S*\p{L}{2})/iu
const COUNTY = /^(?:co|county)\b\.?\s*\p{L}+$|\s+(?:co|county)\b\.?\s*\p{L}+$/iu

/** The street, house number and places of one property's address lines; null when no line names a street. */
export function readValuationAddress(row: ValuationRow): ValuationAddress | null {
  const parts = [row.Address1, row.Address2, row.Address3, row.Address4, row.Address5]
    .flatMap(line => (line ?? '').replace(/\s+/g, ' ').split(/[,;]/)).map(part => part.trim().replace(/\.$/, '')).filter(Boolean)
  for (const [i, part] of parts.entries()) {
    const local = LOCAL_NUMBER.exec(part)?.[1]
    const line = part.replace(MAP_REFERENCE, ' ').replace(LOCAL_NUMBER, ' ').replace(/\s+/g, ' ').trim()
    const lots = LOTS.exec(line)?.[0]
    const name = lots ? line.slice(lots.length) : line
    const numbered = local ? `${local} ${name.replace(/^\d+\s?[A-Z]?\s+/i, '')}` : lots ? `1 ${name}` : /^\d{1,4}\s?[A-Z]?$/i.test(name) && parts[i + 1] ? `${name} ${parts[i + 1]}` : name
    const found = readBusinessLine('IE', numbered) ?? readBusinessLine('IE', `1 ${name}`)
    if (!found || !namesStreet('IE', found.street))
      continue
    const own = local || (!lots && /^\d/.test(numbered))
    const rest = parts.slice(numbered.endsWith(parts[i + 1] ?? '\0') ? i + 2 : i + 1)
    return { street: found.street, ...own ? { number: found.number } : {}, places: rest.flatMap(placesOf) }
  }
  return null
}

/** `BALLYBOFEY/STRANORLAR` as two, `Dublin 17` as Dublin, `Cork City` as Cork; nothing for a county. */
function placesOf(part: string): string[] {
  const text = part.replace(/\([^)]*\)/g, ' ').replace(COUNTY, '').replace(/\s+(?:city|town)$/i, '').replace(/^(dublin|limerick|cork)\s*\d+\w?$/i, '$1').replace(/\s+/g, ' ').trim()
  return text.split('/').map(name => name.trim()).filter(name => foldText(name).length > 1 && !/\d/.test(name) && !/^(?:ireland|unit|floor|block)\b/i.test(name))
}
