/**
 * A country named at the end of a query (#264): `Oxford Street, London, UK`,
 * `via roma 10 torino italia`. People paste whole addresses, and the country
 * says which of two Londons is meant.
 *
 * Pure: the names come from the runtime's own `Intl.DisplayNames`, in the
 * languages of the launch countries, read once at start.
 */

import type { TokenizedQuery } from './types'
import { foldText } from '../normalize'
import { PROFILES } from '../profiles'
import { STREET_TYPES } from '../profiles/languages'

/** Names people write that are not a country's own name in any language. */
const OTHER_NAMES: Record<string, readonly string[]> = {
  US: ['us', 'usa', 'united states of america', 'america'],
  GB: ['uk', 'gb', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'],
  NL: ['the netherlands', 'holland'],
  CZ: ['czech republic'],
  TR: ['turkey'],
  PH: ['ph', 'phl', 'philippines', 'pilipinas', 'republic of the philippines', 'republika ng pilipinas'],
}

/** Names that are also a city or region of the country: the words stay in the search. */
const ALSO_A_TOWN: ReadonlySet<string> = new Set(['MX', 'LU'])

/** Names that are a town elsewhere (Holland, Michigan) or a common word: never enough without the reading as typed. */
const AMBIGUOUS: ReadonlySet<string> = new Set(['holland', 'america'])

/** Folded name to country code, for the launch countries. */
const NAMES: ReadonlyMap<string, string> = (() => {
  const names = new Map<string, string>()
  const languages = [...new Set(['en', ...PROFILES.flatMap(p => p.languages)])]
  const display = languages.map(language => new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }))
  const add = (name: string | undefined, code: string): void => {
    const folded = name && foldText(name)
    if (folded && !names.has(folded))
      names.set(folded, code)
  }
  for (const { code } of PROFILES) {
    for (const d of display) add(d.of(code), code)
    for (const name of OTHER_NAMES[code] ?? []) add(name, code)
  }
  return names
})()

const LONGEST = Math.max(...[...NAMES.keys()].map(name => name.split(' ').length))

/** Words after which a country's name belongs to the street, town or region: `rue de france`, `new mexico`, `via italia`, `central greece`. */
const LEADS_NAME: ReadonlySet<string> = new Set([
  ...STREET_TYPES.flatMap(type => Object.values(type.forms).flat()),
  ...['north', 'south', 'east', 'west', 'northern', 'southern', 'eastern', 'western', 'central', 'little'],
  ...['new', 'of', 'the', 'de', 'du', 'des', 'del', 'della', 'di', 'da', 'do', 'd', 'l', 'la', 'le', 'van', 'von', 'der', 'den'],
])

export interface NamedCountry {
  country: string
  /** The query without the country's name; the query itself where the name is a town's too. */
  rest: TokenizedQuery
  /** Written after a comma, as a country is; without one the query is read as typed too. */
  sure: boolean
}

/** The country a query ends in, or undefined. `allowed` is the request's own `countries`. */
export function countryNamed(query: TokenizedQuery, allowed?: readonly string[]): NamedCountry | undefined {
  const { tokens } = query
  const last = tokens[tokens.length - 1]
  if (!last || last.shape !== 'word' || tokens.length < 2)
    return undefined

  const lineStart = tokens.findIndex(token => token.segment === last.segment)
  let at = -1
  let country: string | undefined
  let name = ''
  for (let from = Math.max(1, tokens.length - LONGEST); from < tokens.length && !country; from++) {
    // Never across a comma, and never part of what is written after one.
    if (from < lineStart || (lineStart > 0 && from > lineStart))
      continue
    name = tokens.slice(from).map(token => token.text).join(' ')
    country = NAMES.get(name)
    at = from
  }
  if (!country || (allowed?.length && !allowed.some(code => code.toUpperCase() === country)))
    return undefined

  const afterComma = at === lineStart
  if (!afterComma) {
    const before = tokens[at - 1]!
    const words = tokens.slice(0, at).filter(token => token.shape === 'word')
    // `us` in the middle of a line is a word, or the start of one.
    if (words.length < 2 || before.shape !== 'word' || LEADS_NAME.has(before.text) || name === 'us')
      return undefined
  }

  const sure = afterComma && !AMBIGUOUS.has(name)
  if (ALSO_A_TOWN.has(country))
    return allowed?.length === 1 ? undefined : { country, rest: query, sure }
  // What comes before the last token is never still being typed.
  return { country, rest: { ...query, tokens: tokens.slice(0, at), endsWithSpace: true }, sure }
}
