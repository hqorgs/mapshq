/**
 * Postcode formats for every launch country (#30, shared with the country
 * profiles in #32 and the query classifier in #47).
 *
 * Patterns work on the compact form: folded by the shared normalizer, with
 * spaces and hyphens removed, so `SW1A 2AA`, `sw1a2aa` and `SW1A-2AA` are the
 * same code. Codes written in two parts (UK outward and inward, Canadian
 * FSA and LDU, Dutch digits and letters, `110 00`, `00-950`) also declare
 * the shape of each part so a query tokenizer can join them.
 */

import { foldText } from '../Search/normalize'

export interface PostcodePattern {
  /** A complete code, compact. */
  full: RegExp
  /** A code still being typed: every prefix of a valid compact code matches. */
  partial: RegExp
  /** The two halves of a code commonly written with a space or hyphen. */
  parts?: readonly [RegExp, RegExp]
  /** Country prefixes written before the code (`L-1234`, `LV-1050`, `D-10115`), folded. */
  prefixes: readonly string[]
  /** The coarse prefix indexed on street documents (#30): outward code, FSA, Dutch digits. */
  coarse?: (compact: string) => string
  /**
   * The postcode a longer written form stands for, where the country has no
   * unit postcodes: a US ZIP+4 is its ZIP. Areas and street documents use it.
   */
  area?: (compact: string) => string
  /** The display form. */
  format: (compact: string) => string
  /** One real code, display form. */
  example: string
}

const upper = (s: string): string => s.toUpperCase()

/** A run of digits; every shorter run is a partial code. */
function digits(n: number, opts: { first?: string, split?: number, sep?: string, prefixes?: readonly string[], example: string, prefixFormat?: string }): PostcodePattern {
  const first = opts.first ?? '\\d'
  const split = opts.split
  const sep = opts.sep ?? ' '
  return {
    full: new RegExp(`^${first}\\d{${n - 1}}$`),
    partial: new RegExp(`^(?:${first}\\d{0,${n - 1}})$`),
    parts: split ? [new RegExp(`^${first}\\d{${split - 1}}$`), new RegExp(`^\\d{${n - split}}$`)] : undefined,
    prefixes: opts.prefixes ?? [],
    format: (c: string) => {
      const body = split ? `${c.slice(0, split)}${sep}${c.slice(split)}` : c
      return opts.prefixFormat ? `${opts.prefixFormat}-${body}` : body
    },
    example: opts.example,
  }
}

const CA_FIRST = '[abceghjklmnprstvxy]'
const CA_LETTER = '[abceghj-nprstv-z]'
const IE_ROUTING_LETTER = '[acdefhknprtvwxy]'
const IE_LETTER = '[\\dacdefhknprtvwxy]'

export const POSTCODE_PATTERNS: Readonly<Record<string, PostcodePattern>> = {
  US: {
    full: /^\d{5}(?:\d{4})?$/,
    partial: /^\d{1,9}$/,
    parts: [/^\d{5}$/, /^\d{4}$/],
    prefixes: [],
    area: c => c.slice(0, 5),
    format: c => (c.length === 9 ? `${c.slice(0, 5)}-${c.slice(5)}` : c),
    example: '20500',
  },
  CA: {
    full: new RegExp(`^${CA_FIRST}\\d${CA_LETTER}\\d${CA_LETTER}\\d$`),
    partial: new RegExp(`^${CA_FIRST}(?:\\d(?:${CA_LETTER}(?:\\d(?:${CA_LETTER}\\d?)?)?)?)?$`),
    parts: [new RegExp(`^${CA_FIRST}\\d${CA_LETTER}$`), new RegExp(`^\\d${CA_LETTER}\\d$`)],
    prefixes: [],
    coarse: c => c.slice(0, 3),
    format: c => upper(c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c),
    example: 'K1A 0B1',
  },
  MX: digits(5, { example: '06600' }),
  GL: digits(4, { first: '3', prefixes: ['dk', 'gl'], example: '3900' }),
  GB: {
    full: /^[a-z]{1,2}\d[a-z\d]?\d[a-z]{2}$/,
    partial: /^[a-z]{1,2}(?:\d(?:[a-z\d](?:\d[a-z]{0,2})?|\d[a-z]{0,2})?)?$/,
    parts: [/^[a-z]{1,2}\d[a-z\d]?$/, /^\d[a-z]{2}$/],
    prefixes: [],
    coarse: c => c.slice(0, -3),
    format: c => upper(c.length >= 5 ? `${c.slice(0, -3)} ${c.slice(-3)}` : c),
    example: 'SW1A 2AA',
  },
  IE: {
    full: new RegExp(`^${IE_ROUTING_LETTER}\\d[\\dw]${IE_LETTER}{4}$`),
    partial: new RegExp(`^${IE_ROUTING_LETTER}(?:\\d(?:[\\dw]${IE_LETTER}{0,4})?)?$`),
    parts: [new RegExp(`^${IE_ROUTING_LETTER}\\d[\\dw]$`), new RegExp(`^${IE_LETTER}{4}$`)],
    prefixes: [],
    coarse: c => c.slice(0, 3),
    format: c => upper(c.length === 7 ? `${c.slice(0, 3)} ${c.slice(3)}` : c),
    example: 'D02 X285',
  },
  AT: digits(4, { first: '[1-9]', prefixes: ['a', 'at'], example: '1010' }),
  BE: digits(4, { first: '[1-9]', prefixes: ['b', 'be'], example: '1000' }),
  CH: digits(4, { first: '[1-9]', prefixes: ['ch'], example: '8001' }),
  CZ: digits(5, { first: '[1-7]', split: 3, prefixes: ['cz'], example: '110 00' }),
  DE: digits(5, { prefixes: ['d', 'de'], example: '10115' }),
  DK: digits(4, { first: '[1-9]', prefixes: ['dk'], example: '1050' }),
  EE: digits(5, { first: '[1-9]', prefixes: ['ee'], example: '10111' }),
  ES: {
    full: /^(?:0[1-9]|[1-4]\d|5[0-2])\d{3}$/,
    partial: /^(?:[0-5]|(?:0[1-9]|[1-4]\d|5[0-2])\d{0,3})$/,
    prefixes: ['e', 'es'],
    format: c => c,
    example: '28013',
  },
  FI: digits(5, { prefixes: ['fi'], example: '00100' }),
  FO: digits(3, { first: '[1-9]', prefixes: ['fo'], example: 'FO-100', prefixFormat: 'FO' }),
  FR: digits(5, { prefixes: ['f', 'fr'], example: '75008' }),
  HR: digits(5, { first: '[1-5]', prefixes: ['hr'], example: '10000' }),
  IS: digits(3, { first: '[1-9]', prefixes: ['is'], example: '101' }),
  IT: digits(5, { prefixes: ['i', 'it'], example: '00184' }),
  LI: {
    full: /^94(?:8[5-9]|9[0-8])$/,
    partial: /^9(?:4(?:8[5-9]?|9[0-8]?)?)?$/,
    prefixes: ['fl', 'li'],
    format: c => c,
    example: '9490',
  },
  LT: digits(5, { prefixes: ['lt'], example: 'LT-01103', prefixFormat: 'LT' }),
  LU: digits(4, { first: '[1-9]', prefixes: ['l', 'lu'], example: 'L-1009', prefixFormat: 'L' }),
  LV: digits(4, { first: '[1-9]', prefixes: ['lv'], example: 'LV-1050', prefixFormat: 'LV' }),
  NL: {
    full: /^[1-9]\d{3}(?!sa|sd|ss)[a-z]{2}$/,
    partial: /^[1-9]\d{0,3}$|^[1-9]\d{3}[a-z]{1,2}$/,
    parts: [/^[1-9]\d{3}$/, /^(?!sa|sd|ss)[a-z]{2}$/],
    prefixes: ['nl'],
    coarse: c => c.slice(0, 4),
    format: c => (c.length === 6 ? `${c.slice(0, 4)} ${upper(c.slice(4))}` : upper(c)),
    example: '1012 AB',
  },
  NO: digits(4, { prefixes: ['n', 'no'], example: '0154' }),
  PL: digits(5, { split: 2, sep: '-', prefixes: ['pl'], example: '00-950' }),
  PT: {
    full: /^[1-9]\d{6}$/,
    partial: /^[1-9]\d{0,6}$/,
    parts: [/^[1-9]\d{3}$/, /^\d{3}$/],
    prefixes: ['p', 'pt'],
    coarse: c => c.slice(0, 4),
    format: c => (c.length === 7 ? `${c.slice(0, 4)}-${c.slice(4)}` : c),
    example: '1100-148',
  },
  RS: digits(5, { first: '[1-3]', prefixes: ['rs', 'srb'], example: '11000' }),
  SI: digits(4, { first: '[1-9]', prefixes: ['si'], example: '1000' }),
  SK: digits(5, { first: '[089]', split: 3, prefixes: ['sk'], example: '811 01' }),
  SE: digits(5, { first: '[1-9]', split: 3, prefixes: ['s', 'se'], example: '111 52' }),
  HU: digits(4, { first: '[1-9]', prefixes: ['h', 'hu'], example: '1061' }),
  RO: digits(6, { prefixes: ['ro'], example: '030031' }),
  GR: digits(5, { first: '[1-8]', split: 3, prefixes: ['gr', 'tk'], example: '106 71' }),
  BG: digits(4, { first: '[1-9]', prefixes: ['bg'], example: '1000' }),
  CY: digits(4, { first: '[1-9]', prefixes: ['cy', 'tk'], example: '1010' }),
  MT: {
    full: /^[a-z]{3}\d{4}$/,
    // Three letters alone are the start of a town as often as of a code.
    partial: /^[a-z]{3}\d{1,4}$/,
    parts: [/^[a-z]{3}$/, /^\d{4}$/],
    prefixes: [],
    format: c => upper(c.length === 7 ? `${c.slice(0, 3)} ${c.slice(3)}` : c),
    example: 'VLT 1117',
  },
  PH: {
    // Philippine 4-digit postal codes (1000-9811, PHLPost).
    full: /^(?:[1-8]\d{3}|9[0-7]\d{2}|980\d|981[01])$/,
    partial: /^(?:[1-8]\d{0,3}|9(?:[0-7]\d{0,2}|8(?:0\d?|1[01]?)?)?)$/,
    prefixes: ['ph'],
    format: c => c,
    example: '1000',
  },
}

/** Fold a postcode as written and drop spaces and hyphens. */
export function compactPostcode(raw: string): string {
  return foldText(raw).replaceAll(' ', '')
}

function pattern(country: string): PostcodePattern | undefined {
  return POSTCODE_PATTERNS[country.toUpperCase()]
}

/**
 * The compact, lower-case code of a value with spaces and punctuation
 * already removed, or null when it is not a full postcode of the country.
 * A written country prefix (`L1009`, `NL1012AB`) is dropped.
 */
export function canonicalPostcode(country: string, alnum: string): string | null {
  const p = pattern(country)
  if (!p) return null
  const code = alnum.toLowerCase()
  if (p.full.test(code)) return code
  for (const prefix of p.prefixes) {
    const rest = code.startsWith(prefix) ? code.slice(prefix.length) : ''
    if (rest && p.full.test(rest)) return rest
  }
  return null
}

/**
 * The key a full unit postcode is stored under in Tier 2 (`SW1A2AA`): compact,
 * upper case, prefix dropped. Null when `raw` is not a full code, or the
 * country has no unit postcodes.
 */
export function unitPostcodeKey(country: string, raw: string): string | null {
  if (!pattern(country)?.coarse) return null
  return canonicalPostcode(country, raw.replace(/[^0-9a-z]/gi, ''))?.toUpperCase() ?? null
}

/** Strip a country prefix (`L-1234` to `1234`) when the country declares it. */
export function stripPostcodePrefix(country: string, raw: string): string {
  const p = pattern(country)
  const words = foldText(raw).split(' ')
  if (p && words.length > 1 && p.prefixes.includes(words[0]!))
    return words.slice(1).join('')
  return words.join('')
}

/** Whether the text is a complete postcode of the country. */
export function isPostcode(country: string, raw: string): boolean {
  const p = pattern(country)
  return !!p && p.full.test(stripPostcodePrefix(country, raw))
}

/** Whether the text could be the start of a postcode of the country. */
export function isPartialPostcode(country: string, raw: string): boolean {
  const p = pattern(country)
  const compact = stripPostcodePrefix(country, raw)
  return !!p && compact.length > 0 && p.partial.test(compact)
}

/** The display form of a postcode, or the folded input when it is not valid. */
export function formatPostcode(country: string, raw: string): string {
  const p = pattern(country)
  const compact = stripPostcodePrefix(country, raw)
  return p && p.full.test(compact) ? p.format(compact) : compact
}

/** The coarse searchable prefix (or the code a longer form stands for), or the whole compact code. */
export function coarsePostcode(country: string, raw: string): string {
  const p = pattern(country)
  const compact = stripPostcodePrefix(country, raw)
  if (!p?.full.test(compact)) return compact
  return p.coarse ? p.coarse(compact) : p.area ? p.area(compact) : compact
}
