/**
 * Greek street names as people write them (#386). The cadastre has them in
 * capitals, which carry no accents in Greek, and puts a shortened first name
 * last: `ΠΑΠΑΝΔΡΕΟΥ ΑΝ.` is shown as Αν. Παπανδρέου.
 *
 * `database/data/greek-accents.json` holds the words of its street names that
 * businesses write with an accent, made by `scripts/greek-accents.ts` from the
 * addresses in Overture's places. Only what is shown changes: folding drops
 * accents, so searches and street ids stay as they are.
 */

import { readFileSync } from 'node:fs'
import { path } from '@stacksjs/path'

export interface GreekAccentsFile { source: string, licence: string, release: string, words: string[] }

export const greekAccentsFile = (): string => path.projectPath('database/data/greek-accents.json')

/** At least this many addresses write the word with an accent, and this share of them the same one. */
export const WRITTEN_AT_LEAST = 3
export const AGREEING_ON_ACCENT = 2 / 3

export const GREEK_WORD = /[\u0370-\u03FF\u1F00-\u1FFF]+/g
const VOWELS = /ου|ει|αι|οι|υι|αυ|ευ|ηυ|[αεηιουω]/g

/** A word in small letters, its accents kept, and a last σ as ς. */
export const smallGreek = (word: string): string => word.normalize('NFC').toLowerCase().replace(/σ$/, 'ς')
export const withoutAccents = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')

/** The one accented spelling of `word` most of its writers agree on; undefined for a word of one syllable, which has none. */
export function agreedAccent(word: string, written: ReadonlyMap<string, number>): string | undefined {
  if ((word.match(VOWELS)?.length ?? 0) < 2)
    return undefined
  const accented = [...written].filter(([form]) => form !== word).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const all = accented.reduce((sum, [, n]) => sum + n, 0)
  const [best, n] = accented[0] ?? ['', 0]
  return all >= WRITTEN_AT_LEAST && n >= all * AGREEING_ON_ACCENT ? best : undefined
}

let known: ReadonlyMap<string, string> | undefined
export function greekAccents(words?: Iterable<string>): ReadonlyMap<string, string> {
  const map = (list: Iterable<string>): ReadonlyMap<string, string> => new Map([...list].map(word => [withoutAccents(word), word]))
  return words ? map(words) : known ??= map((JSON.parse(readFileSync(greekAccentsFile(), 'utf8')) as GreekAccentsFile).words)
}

/** Shortened words that belong behind the name, as a side street's; an avenue's or a square's goes first like a first name. */
const STAYS_LAST = /^(?:παρ|παροδ|οδ|αρ|εθν|επαρχ|περιφ|συν|εργ|κτ|μον)\.$/
const LAST_FIRST = /^((?:λεωφ\.|λεωφορος|παροδος|πλατεια|πλ\.|οδος) )?(\p{L}{4,}) (\p{L}{1,6}\.)$/iu

/** `Παπανδρεου Αν.` as Αν. Παπανδρέου. A word that has an accent keeps it, and one that is cut short gets none. */
export function greekStreet(name: string, accents: ReadonlyMap<string, string> = greekAccents()): string {
  const [, kind = '', family = '', first = ''] = LAST_FIRST.exec(name) ?? []
  const turned = family && !STAYS_LAST.test(withoutAccents(smallGreek(first))) ? `${kind}${first} ${family}` : name
  return turned.replace(GREEK_WORD, (word, at: number) => {
    if (turned[at + word.length] === '.')
      return word
    const small = smallGreek(word)
    const accented = small === withoutAccents(small) ? accents.get(small) : undefined
    return accented?.length === word.length ? [...accented].map((letter, i) => word[i] === small[i] ? letter : i === word.length - 1 && letter === 'ς' && word[i] === 'σ' ? 'ς' : word[i] === word[i]!.toUpperCase() ? letter.toUpperCase() : letter).join('') : word
  })
}
