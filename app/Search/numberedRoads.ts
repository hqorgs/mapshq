/**
 * The ways a numbered road is written in the United States (#362).
 *
 * One register has `United States Highway 22`, the next `US Hwy 22` or `Hwy
 * 22`, and people type `US-22`, `Route 22` or `Highway 22`. Every form of a
 * kind of road folds to one key, to compare two sources by, and a street is
 * indexed under the forms people type, so no query has to be rewritten.
 */

import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'

/** What may stand before a road's kind: `Old US Hwy 70`, `N County Rd 12`. */
const BEFORE_ROAD = '((?:old )?(?:(?:n|s|e|w|ne|nw|se|sw) )?(?:old )?)'
/** A road's number, or the letters Wisconsin and Minnesota give theirs (`County Rd MM`, `Co Rd C2 W`), then nothing but a compass word. */
const ROAD_NUMBER_OR_LETTERS = '(?=\\d|[a-z]{1,2}\\d?(?: (?:n|s|e|w))?$)'
/** States whose registers or whose Census files name a state road by the state (`Old NC 20 Hwy`), but for codes that are street words (`Ct`, `Co`). */
const STATE_ROAD_CODES = 'al|az|ar|ca|fl|ga|id|il|ks|ky|md|mi|mn|mo|ms|mt|nc|nd|ne|nh|nj|nm|nv|ny|oh|ok|pa|ri|sc|sd|tn|tx|ut|va|vt|wa|wi|wv|wy'
const STATE_CODES: ReadonlySet<string> = new Set(STATE_ROAD_CODES.split('|'))

/** How a road number is written, and the one form it is compared in. */
const ROAD_NUMBER_FORMS: readonly [RegExp, string][] = [
  [new RegExp(`^${BEFORE_ROAD}(?:(?:co|county)(?: trunk)? (?:rd|hwy|rte)|cr|c r|cth) ${ROAD_NUMBER_OR_LETTERS}`), '$1county rd '],
  [new RegExp(`^${BEFORE_ROAD}(?:u s|us|united states)(?: (?:hwy|rte))? (?=\\d)`), '$1us hwy '],
  [new RegExp(`^${BEFORE_ROAD}(?:(?:(?:state|st)(?: trunk)?|${STATE_ROAD_CODES}) (?:hwy|rte|rd)|${STATE_ROAD_CODES}|sr|sh|sth) (?=\\d)`), '$1state hwy '],
  [/^()(?:interstate(?: hwy)?|ih|i) (?=\d)/, '$1i '],
  [/^()(?:farm to market(?: rd)?|fm rd) (?=\d)/, '$1fm '],
]
/** The word some write after the number as well: `United States Highway 70 Highway`. */
const HIGHWAY_AFTER = /((?:us|state) hwy (?:\d+[a-z]? ?)+?) hwy$/

/** `cr 210` and `co rd 210` as `county rd 210`, `us 60` and `us 60 hwy` as `us hwy 60`; any other name as it is. */
export function roadNumberKey(name: string): string {
  for (const [form, one] of ROAD_NUMBER_FORMS) {
    if (form.test(name))
      return name.replace(form, one).replace(HIGHWAY_AFTER, '$1')
  }
  return name
}

/** A match key that is a road number (`us hwy 60`, `i 95`, `county rd 12`), the number in its group. */
export const ROAD_NUMBER = /^(?:old |bus |alt )*(?:county rd|us hwy|state hwy|i|fm|rm|m|hwy|rte|loop|spur) (\d+[a-z]?)(?: |$)/

/**
 * What people write for each kind of road, by the kind's key. `Highway 22` and
 * `Route 22` are any main road's, so a register's plain `Hwy 61` is also asked
 * for as the `US-61` or the `State Highway 61` it is.
 */
const WRITTEN: Readonly<Record<string, readonly string[]>> = {
  'us hwy': ['us hwy', 'us', 'united states hwy', 'us rte', 'hwy', 'rte'],
  'state hwy': ['state hwy', 'state rte', 'state rd', 'sr', 'sh', 'hwy', 'rte'],
  'county rd': ['county rd', 'county hwy', 'county rte', 'co rd', 'cr'],
  'i': ['interstate', 'i', 'ih', 'interstate hwy'],
  'fm': ['fm', 'farm to market', 'farm to market rd', 'fm rd'],
  'hwy': ['hwy', 'rte', 'us hwy', 'us', 'state hwy', 'state rte', 'sr'],
  'rte': ['rte', 'hwy', 'us hwy', 'us', 'state hwy', 'state rte', 'sr'],
}
const COMPASS = [...new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS).flat())].join('|')
/** Compass words and `old` before the road's kind. */
const BEFORE = new RegExp(`^(?:(?:old|${COMPASS}) )*`)
/** A road's key: its kind, its number, and what may follow. A street type there makes it another name: `US 1 Ave` is no US Highway 1. */
const ROAD = new RegExp(`^(${Object.keys(WRITTEN).join('|')}) (\\d+[a-z]?|[a-z]{1,2}\\d?)((?: (?:${COMPASS}|(?:north|south|east|west)bound|hwy|rd|bus|business|byp|bypass|alt|alternate))*)$`)

/**
 * The other names of a folded US street name that is a road's number, in the
 * state `state` (`TX`), whose code is one of a main road's names: `ms 481`.
 */
export function numberedRoadForms(name: string, state?: string | null): string[] {
  const before = BEFORE.exec(name)![0]
  // Texas has `I H 20` too.
  const [, kind = '', number = '', after = ''] = ROAD.exec(roadNumberKey(name.slice(before.length).replace(/^i h (?=\d)/, 'i '))) ?? []
  // Only a county gives its roads letters: `Highway A` is a name.
  if (!kind || (!/^\d/.test(number) && kind !== 'county rd'))
    return []
  const code = state?.toLowerCase() ?? ''
  const byState = /^(?:state hwy|hwy|rte)$/.test(kind) && STATE_CODES.has(code) ? [code, `${code} hwy`] : []
  return [...WRITTEN[kind]!, ...byState].map(form => `${before}${form} ${number}${after}`).filter(form => form !== name)
}
