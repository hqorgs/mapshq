/**
 * The ways a numbered road is written in the United States (#362).
 *
 * One register has `United States Highway 22`, the next `US Hwy 22` or `Hwy
 * 22`, and people type `US-22`, `Route 22` or `Highway 22`. Every form of a
 * kind of road folds to one key, to compare two sources by, and a street is
 * indexed under the forms people type, so no query has to be rewritten.
 */

import { foldText } from './normalize'
import { NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import us from './profiles/us'

/** What may stand before a road's kind: `Old US Hwy 70`, `N County Rd 12`. */
const BEFORE_ROAD = '((?:old )?(?:(?:n|s|e|w|ne|nw|se|sw) )?(?:old )?)'
/** A road's number, or the letters that Wisconsin and Minnesota give theirs (`County Rd MM`, `Co Rd C2 W`) and others put before the number (`County Rd N3101`), then nothing but a compass word. */
const ROAD_NUMBER_OR_LETTERS = '(?=\\d|[a-z]{1,2}\\d{0,5}[a-z]?(?: (?:n|s|e|w))?$)'
/** States whose registers or whose Census files name a state road by the state (`Old NC 20 Hwy`), but for codes that are street words (`Ct`, `Co`). */
const STATE_ROAD_CODES = 'al|az|ar|ca|fl|ga|id|il|ks|ky|md|mi|mn|mo|ms|mt|nc|nd|ne|nh|nj|nm|nv|ny|oh|ok|pa|ri|sc|sd|tn|tx|ut|va|vt|wa|wi|wv|wy'
const STATE_CODES: ReadonlySet<string> = new Set(STATE_ROAD_CODES.split('|'))

/** How a road number is written, and the one form it is compared in. */
const ROAD_NUMBER_FORMS: readonly [RegExp, string][] = [
  [new RegExp(`^${BEFORE_ROAD}(?:(?:co|county)(?: trunk| state aid)? (?:rd|hwy|rte|rt)|cr|c r|crd|cord|cth|csah) ${ROAD_NUMBER_OR_LETTERS}`), '$1county rd '],
  [new RegExp(`^${BEFORE_ROAD}(?:u s|us|united states)(?: (?:hwy|rte|rt))? (?=\\d)`), '$1us hwy '],
  [new RegExp(`^${BEFORE_ROAD}(?:(?:(?:state|st)(?: trunk)?|${STATE_ROAD_CODES}) (?:hwy|rte|rt|rd)|${STATE_ROAD_CODES}|sr|sh|sth) (?=\\d)`), '$1state hwy '],
  [/^()(?:interstate(?: hwy)?|ih|i) (?=\d)/, '$1i '],
  [new RegExp(`^${BEFORE_ROAD}(?:farm to market(?: rd)?|fm rd|f m) (?=\\d)`), '$1fm '],
  [new RegExp(`^${BEFORE_ROAD}(?:ranch to market(?: rd)?|ranch rd|rm rd|r m) (?=\\d)`), '$1rm '],
  [new RegExp(`^${BEFORE_ROAD}(?:(?:township|twp) (?:rd|hwy)|twp|tr) (?=\\d)`), '$1township rd '],
  [new RegExp(`^${BEFORE_ROAD}(?:private rd|pvt rd|pr) (?=\\d)`), '$1private rd '],
  [/^()(?:national forest(?: service)?(?: development)? rd|(?:us )?forest(?: service)? rd|(?:usfs|nfs|nf|fs)(?: rd)?) (?=\d)/, '$1forest rd '],
  [/^()(?:bureau of indian affairs(?: (?:rte|rt|rd|hwy))?|bia(?: (?:rte|rt|rd|hwy))?|indian(?: service)? (?:rte|rt)) (?=\d)/, '$1bia rte '],
  [/^()rt (?=\d)/, '$1rte '],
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
export const ROAD_NUMBER = /^(?:old |bus |alt )*(?:county rd|township rd|private rd|forest rd|bia rte|us hwy|state hwy|i|fm|rm|m|hwy|rte|loop|spur) (\d+[a-z]?)(?: |$)/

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
  'rm': ['rm', 'ranch rd', 'ranch to market', 'ranch to market rd', 'rr'],
  'township rd': ['township rd', 'twp rd', 'tr', 'township hwy'],
  'private rd': ['private rd', 'pr', 'pvt rd'],
  'forest rd': ['forest rd', 'forest service rd', 'usfs rd', 'nf', 'fs', 'fs rd'],
  'bia rte': ['bia rte', 'bia', 'indian rte', 'bureau of indian affairs rte'],
  // Missouri's, around Springfield (#384); Texas means its farm to market roads.
  'farm rd': ['farm rd', 'fr'],
  'loop': ['loop', 'state loop', 'state hwy loop'],
  'hwy': ['hwy', 'rte', 'us hwy', 'us', 'state hwy', 'state rte', 'sr'],
  'rte': ['rte', 'hwy', 'us hwy', 'us', 'state hwy', 'state rte', 'sr'],
}
const COMPASS = [...new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS).flat())].join('|')
/** Compass words and `old` before the road's kind. */
const BEFORE = new RegExp(`^(?:(?:old|${COMPASS}) )*`)
/** A road's key: its kind, its number, and what may follow. A street type there makes it another name: `US 1 Ave` is no US Highway 1. */
const ROAD = new RegExp(`^(${Object.keys(WRITTEN).join('|')}) (\\d+[a-z]?|[a-z]{1,2}\\d{0,5}[a-z]?)((?: (?:${COMPASS}|(?:north|south|east|west)bound|hwy|rd|bus|business|byp|bypass|alt|alternate))*)$`)

/**
 * Arkansas names a county's road after the county: `Craighead 534 Road` and `Madison 8501` are
 * County Road 534 in Craighead County and 8501 in Madison, on about 100,000 addresses. So does Lee
 * County, Alabama: `Lee Rd 137`. Arkansas County itself is left out: `Arkansas 5` is the state's road.
 */
const ARKANSAS_COUNTIES = 'ashley|baxter|benton|boone|bradley|calhoun|carroll|chicot|clark|clay|cleburne|cleveland|columbia|conway|craighead|crawford|crittenden|cross|dallas|desha|drew|faulkner|franklin|fulton|garland|grant|greene|hempstead|hot spring|howard|independence|izard|jackson|jefferson|johnson|lafayette|lawrence|lee|lincoln|little river|logan|lonoke|madison|marion|miller|mississippi|monroe|montgomery|nevada|newton|ouachita|perry|phillips|pike|poinsett|polk|pope|prairie|pulaski|randolph|(?:st|saint) francis|saline|scott|searcy|sebastian|sevier|sharp|stone|union|van buren|washington|white|woodruff|yell'
const COUNTY_NAMED: Readonly<Record<string, RegExp>> = {
  ar: new RegExp(`^(?:${ARKANSAS_COUNTIES})(?: county)?(?: (?:rd|hwy))? (\\d+[a-z]?)(?: rd)?$`),
  al: /^lee(?: county)? rd (\d+[a-z]?)$/,
}

/** `Texas State Highway 19` and `Kentucky 89`: the road by its own state's full name, whose compass word may be short (`n carolina hwy 20`). */
const STATE_NAMED: Readonly<Record<string, RegExp>> = Object.fromEntries([...STATE_CODES].map((code) => {
  const [first = '', ...rest] = us.regions[code.toUpperCase()]!.toLowerCase().split(' ')
  const name = [NORTH_AMERICAN_DIRECTIONALS[first] ? `(?:${first}|${NORTH_AMERICAN_DIRECTIONALS[first]})` : first, ...rest].join(' ')
  return [code, new RegExp(`^${BEFORE_ROAD}${name} (?:(?:state )?(?:hwy|rte|rt|rd) )?(?=\\d)`)]
}))

/**
 * The other names of a folded US street name that is a road's number, in the
 * state `state` (`TX`), whose code is one of a main road's names: `ms 481`.
 */
export function numberedRoadForms(name: string, state?: string | null): string[] {
  const code = state?.toLowerCase() ?? ''
  // Some registers give a main road its number alone, `84` in Davie, Florida (#405).
  if (/^\d{1,4}$/.test(name))
    return [...WRITTEN.hwy!, 'state rd', 'county rd', ...STATE_CODES.has(code) ? [code] : []].map(form => `${form} ${name}`)
  // `County Road No 5`; `Navajo Route 12` is Indian Route 12.
  const written = name.replace(/ (?:no|number) (?=\d)/, ' ').replace(STATE_NAMED[code] ?? /^$/, '$1state hwy ').replace(/^navajo(?: service)? (?:rte|rt|rd) (?=\d)/, 'bia rte ').replace(code === 'tx' ? 'farm rd ' : /^$/, 'fm ')
  const before = BEFORE.exec(written)![0]
  // Texas has `I H 20` too, and Ohio `Tr542` and `Cr12`.
  const road = written.slice(before.length).replace(/^i h (?=\d)/, 'i ').replace(/^(tr|twp|cr|rt|sr|sh|us|fm|rm|ih?)(?=\d+[a-z]?(?: |$))/, '$1 ').replace(/^state (?:hwy )?(?=loop \d)/, '')
  const ofCounty = COUNTY_NAMED[code]?.exec(road)?.[1]
  const [, kind = '', number = '', after = ''] = ROAD.exec(ofCounty ? `county rd ${ofCounty}` : roadNumberKey(road)) ?? []
  // Only a county gives its roads letters: `Highway A` is a name.
  if (!kind || (!/^\d/.test(number) && kind !== 'county rd'))
    return []
  const byState = /^(?:state hwy|hwy|rte)$/.test(kind) && STATE_CODES.has(code) ? [code, `${code} hwy`] : []
  return [...WRITTEN[kind]!, ...byState].map(form => `${before}${form} ${number}${after}`).filter(form => form !== name)
}

/** What is written before a road's number, for `isRoadKind`. */
const KINDS_WRITTEN: ReadonlySet<string> = new Set([
  ...Object.values(WRITTEN).flat(),
  ...[...STATE_CODES].flatMap(code => [code, `${code} hwy`, `${code} rte`, `${code} rd`]),
  ...Object.values(us.regions).map(name => foldText(name)).flatMap(name => [`${name} hwy`, `${name} rte`, `${name} state hwy`, `${name} state rte`]),
])

/**
 * Whether these words of a query are a kind of road, so that the number after
 * them is the road's: `county rd`, `old us hwy`, `rm`. A house number comes
 * before the street in the United States.
 */
export function isRoadKind(words: readonly string[]): boolean {
  const text = words.join(' ')
  return KINDS_WRITTEN.has(text.slice(BEFORE.exec(`${text} `)![0].length))
}
