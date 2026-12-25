/**
 * Numbers inside a street's name (#279).
 *
 * Streets are named after dates (`3 Maja`, `Via IV Novembre`, `Rue du 8 Mai
 * 1945`) and, in Italy, after kings and popes with a number (`Corso Vittorio
 * Emanuele II`). Such a number is never the house's, and registers do not
 * agree on how to write it: Milan has `Vittorio Emanuele Secondo`, Udine
 * `Vittorio Emanuele II`.
 */

import type { CountryProfile } from './CountryProfile'
import type { Language } from './profiles/languages'
import { foldText } from './normalize'

/** The months as a date in a street's name has them (Polish `3 maja`, Czech `28. října`), January first. */
const MONTHS: Partial<Record<Language, string>> = {
  bg: 'януари февруари март април май юни юли август септември октомври ноември декември',
  ca: 'gener febrer març abril maig juny juliol agost setembre octubre novembre desembre',
  cs: 'ledna února března dubna května června července srpna září října listopadu prosince',
  da: 'januar februar marts april maj juni juli august september oktober november december',
  de: 'januar februar märz april mai juni juli august september oktober november dezember',
  es: 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre',
  fr: 'janvier février mars avril mai juin juillet août septembre octobre novembre décembre',
  hr: 'siječnja veljače ožujka travnja svibnja lipnja srpnja kolovoza rujna listopada studenoga prosinca',
  it: 'gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre',
  no: 'januar februar mars april mai juni juli august september oktober november desember',
  pl: 'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia',
  pt: 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro',
  ro: 'ianuarie februarie martie aprilie mai iunie iulie august septembrie octombrie noiembrie decembrie',
  sk: 'januára februára marca apríla mája júna júla augusta septembra októbra novembra decembra',
  sl: 'januarja februarja marca aprila maja junija julija avgusta septembra oktobra novembra decembra',
  sr: 'januara februara marta aprila maja juna jula avgusta septembra oktobra novembra decembra',
}

/** The words a date may have before its month (`2 de mayo`), folded. */
const MONTH_LINKS: ReadonlySet<string> = new Set(['de', 'di', 'd'])

interface NumeralStyle {
  /** 1 to 31 as a day is written out, folded. */
  days: readonly string[]
  /** How a day that is written out is written otherwise. */
  otherwise: (n: number) => string
  /** First names of kings and popes that take a number, and that number written out from 1. */
  rulers?: { names: ReadonlySet<string>, ordinals: readonly string[] }
}

const ROMAN: ReadonlyArray<readonly [number, string]> = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]

/** `4` as `iv`. */
export function romanOf(n: number): string {
  let left = n
  let out = ''
  for (const [value, letters] of ROMAN) {
    for (; left >= value; left -= value)
      out += letters
  }
  return out
}

const LARGEST = 31
const ROMAN_NUMBERS: ReadonlyMap<string, number> = new Map(Array.from({ length: LARGEST }, (_, i) => [romanOf(i + 1), i + 1]))

const STYLES: Partial<Record<Language, NumeralStyle>> = {
  it: {
    days: 'primo due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove venti ventuno ventidue ventitre ventiquattro venticinque ventisei ventisette ventotto ventinove trenta trentuno'.split(' '),
    otherwise: romanOf,
    rulers: {
      names: new Set('alessandro amedeo benedetto bonifacio carlo clemente emanuele federico ferdinando giovanni giulio gregorio innocenzo leone martino paolo pio sisto umberto urbano'.split(' ')),
      ordinals: 'primo secondo terzo quarto quinto sesto settimo ottavo nono decimo undicesimo dodicesimo tredicesimo quattordicesimo quindicesimo sedicesimo diciassettesimo diciottesimo diciannovesimo ventesimo ventunesimo ventiduesimo ventitreesimo'.split(' '),
    },
  },
  fr: {
    days: ['premier', ...'deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize'.split(' '), 'dix sept', 'dix huit', 'dix neuf', 'vingt', 'vingt et un', 'vingt deux', 'vingt trois', 'vingt quatre', 'vingt cinq', 'vingt six', 'vingt sept', 'vingt huit', 'vingt neuf', 'trente', 'trente et un'],
    otherwise: n => n === 1 ? '1er' : String(n),
  },
  es: {
    days: ['primero', ...'dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'.split(' '), 'treinta y uno'],
    otherwise: String,
  },
}

/** Most words a written-out day has (`vingt et un`). */
const LONGEST_DAY = 3

const monthsByLanguage = new Map<Language, ReadonlySet<string>>()

function monthsOf(language: Language): ReadonlySet<string> {
  let months = monthsByLanguage.get(language)
  if (!months) {
    months = new Set((MONTHS[language] ?? '').split(' ').filter(Boolean).map(month => foldText(month)))
    monthsByLanguage.set(language, months)
  }
  return months
}

const isMonth = (word: string | undefined, profile: CountryProfile): boolean => !!word && profile.languages.some(language => monthsOf(language).has(word))

/** The day a word names in digits (`4`, `1er`) or Roman numerals (`iv`), or undefined. */
function dayOf(word: string | undefined): number | undefined {
  const n = Number(/^(\d{1,2})(?:er)?$/.exec(word ?? '')?.[1] ?? ROMAN_NUMBERS.get(word ?? ''))
  return n >= 1 && n <= LARGEST ? n : undefined
}

/**
 * Whether the number at `at` belongs to a date in the street's name: the day
 * right before a month, or the year right after one that follows a day.
 */
export function isDateNumber(words: readonly string[], at: number, profile: CountryProfile): boolean {
  if (dayOf(words[at]) !== undefined)
    return isMonth(words[MONTH_LINKS.has(words[at + 1] ?? '') ? at + 2 : at + 1], profile)
  if (!/^(?:1[89]\d\d|20[0-2]\d)$/.test(words[at] ?? '') || !isMonth(words[at - 1], profile))
    return false
  const day = words[MONTH_LINKS.has(words[at - 2] ?? '') ? at - 3 : at - 2]
  return dayOf(day) !== undefined || profile.languages.some(language => STYLES[language]?.days.some(spelled => spelled.split(' ').at(-1) === day))
}

/**
 * A folded street text with the number in its name written the other way
 * (`via iv novembre` and `via 4 novembre` as `via quattro novembre`, and that
 * as `via iv novembre`), or undefined when it has none.
 */
export function otherNumeral(text: string, profile: CountryProfile): string | undefined {
  const words = text.split(' ')
  const replaced = (from: number, length: number, by: string): string => [...words.slice(0, from), by, ...words.slice(from + length)].join(' ')
  for (const language of profile.languages) {
    const style = STYLES[language]
    if (!style)
      continue
    for (let i = 1; i < words.length; i++) {
      if (monthsOf(language).has(words[i]!)) {
        const end = MONTH_LINKS.has(words[i - 1]!) ? i - 1 : i
        const n = dayOf(words[end - 1])
        if (n !== undefined)
          return replaced(end - 1, 1, style.days[n - 1]!)
        // The longest first: `vingt deux` is not `deux`.
        for (let length = Math.min(LONGEST_DAY, end); length > 0; length--) {
          const day = style.days.indexOf(words.slice(end - length, end).join(' '))
          if (day >= 0)
            return replaced(end - length, length, style.otherwise(day + 1))
        }
      }
      if (style.rulers?.names.has(words[i - 1]!)) {
        const { ordinals } = style.rulers
        const n = dayOf(words[i])
        if (n !== undefined && ordinals[n - 1])
          return replaced(i, 1, ordinals[n - 1]!)
        const spelled = ordinals.indexOf(words[i]!)
        if (spelled >= 0)
          return replaced(i, 1, romanOf(spelled + 1))
      }
    }
  }
  return undefined
}
