/**
 * Portuguese street names with the small words people write (#413). The
 * register leaves most of them out: `Avenida Liberdade` is Avenida da
 * Liberdade, and `Rua Tomas Anunciacao` is Rua Tomas da Anunciacao.
 *
 * `database/data/portuguese-names.json` holds the names that businesses write
 * with such words, made by `scripts/portuguese-names.ts` from the addresses in
 * Overture's places. The name counts whatever the type before it: Rua da
 * Igreja, Largo da Igreja. A word is only added, never moved or taken out.
 *
 * Only what is shown changes. A search leaves the small words out in Portugal
 * (`optionalWords`), so the searchable name and the street's id stay.
 */

import { readFileSync } from 'node:fs'
import { path } from '@stacksjs/path'
import { foldText } from '../Search/normalize'
import pt from '../Search/profiles/pt'

export interface PortugueseNamesFile { source: string, licence: string, release: string, names: string[] }

export const portugueseNamesFile = (): string => path.projectPath('database/data/portuguese-names.json')

/** At least this many addresses give the name, and this share of them the same small words. */
export const WRITTEN_AT_LEAST = 3
export const AGREEING_ON_WORDS = 0.6

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))
const TYPES = words('rua r avenida av ave aven travessa tv trav tr largo lg lgo praca pc pca prc praceta pct pcta beco bc estrada est estr estrd caminho cam calcada cc calc alameda al ala quinta qta qt urbanizacao urb bairro br lugar lug ladeira ld rotunda rot impasse viela vl azinhaga az patio escadas escadinhas parque passeio jardim campo rampa vereda cais zona loteamento lot sitio monte casal praia acesso via viaduto ponte gaveto terreiro adro')
const SMALL = words('de da do dos das e')
const MONTHS = words('janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro')
const WORD = /[\p{L}\d]+/gu

export interface NameParts {
  /** The name without its type and small words, titles written out: `antonio feliciano castilho`. */
  key: string
  /** Where each of its words begins, and the small words before it. */
  parts: Array<{ at: number, small: string }>
}

/** A street's name taken apart; undefined for one without a type or a name of its own. */
export function nameParts(street: string): NameParts | undefined {
  const [type, ...rest] = [...street.matchAll(WORD)].map(m => ({ at: m.index, word: foldText(m[0]) }))
  if (!type || !TYPES.has(type.word))
    return undefined
  const key: string[] = []
  const parts: NameParts['parts'] = []
  let small: string[] = []
  for (const { at, word } of rest) {
    if (SMALL.has(word)) {
      small.push(word)
      continue
    }
    key.push(word.length > 1 ? pt.shortEndings?.get(word) ?? word : word)
    parts.push({ at, small: small.join(' ') })
    small = []
  }
  // A name that ends in one is cut short: `Rua Nossa Senhora da`.
  return parts.length && !small.length ? { key: key.join(' '), parts } : undefined
}

/** A name of the list: its key, and the small words before each of its words. */
export type SmallWords = ReadonlyMap<string, readonly string[]>
const taken = (name: string): [string, string[]] | undefined => {
  const parsed = nameParts(`rua ${name}`)
  return parsed && [parsed.key, parsed.parts.map(part => part.small)]
}

/** The small words most of its writers agree on, `form` being those before each word, joined by `|`; undefined where they do not. */
export function agreedWords(written: ReadonlyMap<string, number>): string[] | undefined {
  const all = [...written.values()].reduce((sum, n) => sum + n, 0)
  const [best, n] = [...written].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? ['', 0]
  return all >= WRITTEN_AT_LEAST && n >= all * AGREEING_ON_WORDS ? best.split('|') : undefined
}

let known: SmallWords | undefined
export function portugueseNames(names?: Iterable<string>): SmallWords {
  const map = (list: Iterable<string>): SmallWords => new Map([...list].flatMap(name => [taken(name) ?? []].filter(entry => entry.length)) as Array<[string, string[]]>)
  return names ? map(names) : known ??= map((JSON.parse(readFileSync(portugueseNamesFile(), 'utf8')) as PortugueseNamesFile).names)
}

/** `Rua Igreja` as Rua da Igreja, and `Rua 25 Abril` as Rua 25 de Abril. */
/** A type written short and in full, one behind the other: `Fte Fonte Boa` (#464). */
const TYPE_TWICE = /^(?:Fte\.? (?=Fonte \S)|Crzt\.? (?=Cruzamento \S))/i

export function portugueseStreet(written: string, names: SmallWords = portugueseNames()): string {
  const street = written.replace(TYPE_TWICE, '')
  const parsed = nameParts(street)
  if (!parsed)
    return street
  const [first = '', second = '', third] = parsed.key.split(' ')
  const date = /^\d{1,2}$/.test(first) && MONTHS.has(second) && third === undefined
  const wanted = date ? ['', 'de'] : names.get(parsed.key)
  // The register has another small word somewhere: it knows better.
  if (!wanted || parsed.parts.some(({ small }, i) => small && small !== wanted[i]))
    return street
  return parsed.parts.reduceRight((name, { at, small }, i) => small || !wanted[i] ? name : `${name.slice(0, at)}${wanted[i]} ${name.slice(at)}`, street)
}
