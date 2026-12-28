/**
 * The ways a numbered road is written in Canada (#399).
 *
 * The register has `Route 133` in New Brunswick and `Highway 7` in Nova Scotia
 * for the same kind of road, and people type `NB-133`, `Hwy 133` and `Rte 7`.
 * The Prairies count their roads by the survey's grid (`Range Road 245`, `Twp
 * Rd 540`), Ontario by county and concession, Quebec by `rang`. As in the
 * United States (numberedRoads.ts) a street is indexed under the forms people
 * type, so no query has to be rewritten.
 */

/** `Old Highway 117`, and the site a rural address of Alberta names before its road (`11404 Range Road 52`). */
const BEFORE = '((?:old |\\d{4,} )?)'
/** A number with its letter, then nothing but a compass word. */
const NUMBER = '(\\d+[a-z]?)((?: (?:n|s|e|w|o|ne|nw|se|sw))?)$'

/** Ontario's counties and regions, which give a road their own name: `Grey Road 1` is Grey County Road 1. */
const COUNTIES = 'brant|bruce|dufferin|elgin|essex|frontenac|grey|haldimand|haliburton|hastings|huron|kent|lambton|lanark|middlesex|norfolk|northumberland|oxford|perth|peterborough|renfrew|simcoe|wellington'
const REGIONS = 'durham|halton|muskoka|niagara|peel|waterloo|york'

/** Each kind of road as it is indexed, with what people write for it. */
const KINDS: readonly (readonly [RegExp, readonly string[]])[] = [
  [new RegExp(`^${BEFORE}(?:hwy|rte) ${NUMBER}`), ['hwy', 'rte']],
  [new RegExp(`^${BEFORE}provincial trunk hwy ${NUMBER}`), ['provincial trunk hwy', 'pth', 'hwy']],
  [new RegExp(`^${BEFORE}provincial rd ${NUMBER}`), ['provincial rd', 'pr', 'hwy']],
  [new RegExp(`^${BEFORE}(?:range|rge) rd ${NUMBER}`), ['range rd', 'rge rd', 'rg rd', 'rr', 'range']],
  [new RegExp(`^${BEFORE}(?:township|twp) rd ${NUMBER}`), ['township rd', 'twp rd', 'twp', 'tr']],
  [new RegExp(`^${BEFORE}(?:county rd|cr) ${NUMBER}`), ['county rd', 'co rd', 'cr']],
  [new RegExp(`^${BEFORE}regional rd ${NUMBER}`), ['regional rd', 'reg rd', 'rr']],
  [new RegExp(`^${BEFORE}concession(?: rd)? ${NUMBER}`), ['concession', 'concession rd', 'conc', 'con']],
]
const OF_COUNTY = new RegExp(`^()(${COUNTIES})(?: county)? rd ${NUMBER}`)
const OF_REGION = new RegExp(`^()(${REGIONS})(?: regional)? rd ${NUMBER}`)
/** `10th Line` and `10e Rang`, which are also written `Line 10` and `Rang 10`. */
const COUNTED = /^(\d+)(?:st|nd|rd|th|e|er|re)? (line|rang|concession(?: rd)?|sideroad)((?: (?:n|s|e|w|o))?)$/
const COUNTED_AFTER = /^(line|rang) (\d+)((?: (?:n|s|e|w|o))?)$/

/** Provinces and territories whose code people put before a highway's number (`AB-813`). */
const PROVINCES: ReadonlySet<string> = new Set('ab bc mb nb nl ns nt on pe qc sk yt'.split(' '))

/** `10th`, `1st`. */
function ordinal(n: number): string {
  const last = n % 100 >= 11 && n % 100 <= 13 ? 0 : n % 10
  return `${n}${last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'}`
}

/** The other names of a folded Canadian street name that is a road's number, in the province `region` (`NB`). */
export function canadianRoadForms(name: string, region?: string | null): string[] {
  const code = region?.toLowerCase() ?? ''
  const others = (forms: readonly string[]): string[] => [...new Set(forms)].filter(form => form !== name)
  for (const [kind, written] of KINDS) {
    const [, before = '', number, after = ''] = kind.exec(name) ?? []
    if (number)
      return others([...written, ...written.includes('hwy') && PROVINCES.has(code) ? [code] : []].map(form => `${before}${form} ${number}${after}`))
  }
  const [, , county, ofCounty, countySide = ''] = OF_COUNTY.exec(name) ?? []
  if (county)
    return others([`${county} rd`, `${county} county rd`, 'county rd'].map(form => `${form} ${ofCounty}${countySide}`))
  const [, , area, ofRegion, regionSide = ''] = OF_REGION.exec(name) ?? []
  if (area)
    return others([`${area} rd`, `${area} regional rd`, 'regional rd'].map(form => `${form} ${ofRegion}${regionSide}`))
  const [, counted, kind = '', side = ''] = COUNTED.exec(name) ?? []
  if (counted)
    return others([`${counted} ${kind}${side}`, `${kind} ${counted}${side}`])
  const [, before = '', n, end = ''] = COUNTED_AFTER.exec(name) ?? []
  if (n)
    return others(before === 'line' ? [`${n} line${end}`, `${ordinal(Number(n))} line${end}`] : [`${n} rang${end}`, `${n}e rang${end}`])
  return []
}

/** What is written before a road's number, for `isCanadianRoadKind`. */
const KINDS_WRITTEN = new RegExp(`^(?:old )?(?:${[...new Set(KINDS.flatMap(([, written]) => written)), 'line', 'rang', 'trans canada hwy', ...PROVINCES, `(?:${[...PROVINCES].join('|')}) (?:hwy|rte)`, `(?:${COUNTIES}|${REGIONS})(?: county| regional)? rd`].join('|')})$`)

/** Whether these words of a query are a kind of road, so that the number after them is the road's (`isRoadKind` in numberedRoads.ts). */
export function isCanadianRoadKind(words: readonly string[]): boolean {
  return KINDS_WRITTEN.test(words.join(' '))
}
