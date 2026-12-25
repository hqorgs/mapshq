import type { TownWithin } from '../CountryProfile'
import { defineProfile } from '../CountryProfile'

/** Saints as the municipalities write them: `St. Veit`, for the register's `St.Veit`. */
const spaced = (name: string): string => name.replace(/\b(St|Bad St)\.(?=\p{L})/gu, '$1. ')
const plain = (name: string): string => spaced(name).replace(/\bSankt /g, 'St. ').toLowerCase()

/** What tells a town from others of its name, as the register shortens it: `/Mur`, ` b.Wien`, ` o.d.Aist`. */
const SHORTENED = /(?:\/| (?:[a-z]\.)+ ?)(.+)$/
/** Shortened Länder and regions, whose letters are not in the full name's order. */
const REGIONS = /^(Bgld|Ktn|N[ÖO]|O[ÖO]|Ostt|Sbg|Stmk|T|Wstmk)\.?$/

/**
 * The register gives a town in short (`Bruck/Mur`, `St.Veit/Glan`) and its
 * municipality in full (`Bruck an der Mur`), as the unit above it (#316).
 * Where both are one town, the full name is the one people write. A smaller
 * place (`Thunau/Kamp`, in Gars am Kamp) has no full name in the register.
 */
function townName(name: string, within?: TownWithin): string {
  const municipality = within?.region
  const short = SHORTENED.exec(name)
  if (municipality && (short || name.includes('.'))) {
    const head = plain(short ? name.slice(0, short.index) : name)
    const full = plain(municipality)
    const told = short?.[1]!.split(/[ -]/).at(-1)!
    if (full === head || (told && full.startsWith(`${head} `) && (REGIONS.test(told) || full.slice(head.length).includes(told.slice(0, 4).toLowerCase()))))
      return spaced(municipality)
  }
  return spaced(name).replace(/ b\. ?(?=\p{Lu})/u, ' bei ')
}

/** Austria. */
export default defineProfile({
  code: 'AT',
  name: 'Austria',
  languages: ['de'],
  numberPosition: 'last',
  template: '{street} {number} {unit}, {postcode} {city}',
  townName,
  townNames: {
    Wien: ['Vienna'],
  },
})
