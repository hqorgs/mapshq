/**
 * Query tokenizer (#47). Pure: folds with the shared normalizer, keeps
 * commas and semicolons as segment boundaries, keeps house-number and postcode compounds
 * (`12/3`, `12-14`, `00-950`, `L-1234`) whole, and records whether the last
 * token is still being typed.
 */

import type { Token, TokenizedQuery, TokenShape } from './types'
import { foldText, foldWords } from '../normalize'

/** A piece as typed that may be one number, though the fold makes two words of it: `4.1`, `s/n` (`numberParts.ts`). */
const NUMBER_PIECE = /^(?:\d+[a-z]{0,2}\.\d{1,2}|s[/.-]n\.?)$/i

/**
 * Digits (optionally lettered) joined by `/` or `-`, a number with a register's
 * addition (`101B-A`, `10-A12`, #277), or a country prefix on a postcode.
 */
const COMPOUND = /^(?:\d+[a-z]?(?:[/-]\d+[a-z]?)+|\d+[a-z]-[a-z]{1,4}|\d+[a-z]?-[a-z]{1,2}\d{1,4}[a-z]?|[a-z]{1,3}-\d{3,7})$/i
/** A range written with spaces or a dash (`2 - 8`, `2–8`, #294). The fold would leave two numbers. */
const SPACED_RANGE = /(?<=^|\s)(\d{1,4})([a-z]?)(?:\s+-\s+|\s*\u2013\s*)(\d{1,4}[a-z]?)(?=\s|$)/gi
/** A slash typed with a space beside it: `481 /22`, `15/ 17` (#363). */
const SPACED_SLASH = /(?<=(?:^|\s)\d{1,5}[a-z]?)(?:\s+\/\s*|\/\s+)(?=\d)/gi
/**
 * The flats of a house in brackets at its number, as Mexico's register of businesses
 * lists them: `104(204,304,404)`, `1040(1040-1,1040-2)`. Their commas end no part of
 * the address, and the house is the number before them. The last bracket may still be typed.
 */
const LISTED_FLATS = /(?<=(?:^|[\s,])\d{1,5}[a-z]?)\s?\(\d+[a-z]?(?:-\d+[a-z]?)*\s*(?:,\s*(?:\d+[a-z]?(?:-\d+[a-z]?)*\s*)?)*(?:\)|$)/gi
/**
 * The dash of `618-10 Street NW`: house 618 on 10 Street, as western Canada writes it. A street
 * type that ends the part of the address, or that only a quarter of the city follows, has the
 * number before it for its name. `5-7 Street Lane` and `5-7 avenue Foch` have one of their own.
 */
const NUMBERED_STREET = /(?<=(?:^|[\s,])\d{1,6}[a-z]?)-(?=\d{1,3}[a-z]?(?:st|nd|rd|th)?\s+(?:street\s*$|(?:street|st|avenue|ave|av)\b\.?(?:\s*,|\s+[ns][ew]\b)))/gi
/** The widest one: `5 - 1010 Wien` is a number and a postcode. */
const MAX_SPACED_RANGE = 60

/** A letter that belongs to the word after it: `'s-Gravenhage`, `s-Gravenhage`, `'t`. */
const OPENS_NAME = /^(?:['’‘`][a-z]|[a-z]-[a-z]{2})/i
/** A number with its sign written to it: `nº36`, `n°36`, `№36`. The sign is no part of a name. */
const SIGNED_NUMBER = /^(?:n\.?[º°]\.?|№)(?=\d)/i
/** The dot before a raised letter: `1.º`, `Dt.º`. */
const ORDINAL_DOT = /\.(?=[ºª])/g
/** Portugal's ground floor, `rés-do-chão`. */
const GROUND_FLOOR = /^r\/c$/i
/** A number and its letter: `111-A` (#422). */
const LETTERED_NUMBER = /^\d{1,5}-[a-z]$/i
/** A house and flat with the word for the flat written to them, as Latvians do: `4-222.kab`. */
const WORD_AFTER_COMPOUND = /(?<=^\d+[a-z]?-\d+[a-z]?)\.(?=\p{L}{2,}\.?$)/iu
/** Hawaii's ʻokina and whatever is typed for it, between two vowels: `Kapiʻolani`, `Ali'i`. Not `O'Connor`. */
const VOWEL_MARK = /(?<=[aeiouāēīōū]\p{M}*)[ʻʼ‘’'`´](?=[aeiouāēīōū])/iu
const ENDS_IN_SEPARATOR = /[\s,]$/u
const WHITESPACE = /\s+/u
/** What ends a part of an address: `Bulevar Mihajla Pupina 4; lok 1`. A pasted address may have a line for each. */
const SEGMENT_END = /[,;\n]/

function shapeOf(text: string): TokenShape {
  let hasDigit = false
  let hasAlpha = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 48 && c <= 57) hasDigit = true
    else if (c >= 97 && c <= 122) hasAlpha = true
    else return 'alnum'
    if (hasDigit && hasAlpha) return 'alnum'
  }
  if (hasDigit) return 'number'
  if (hasAlpha) return 'word'
  return 'alnum'
}

/** Fold a compound piece by piece so its separators survive. */
function foldCompound(chunk: string): string {
  // Fast ASCII path for compounds (digits, ASCII letters, `/` and `-`).
  let out = ''
  for (let i = 0; i < chunk.length; i++) {
    const c = chunk.charCodeAt(i)
    if (c >= 65 && c <= 90) out += String.fromCharCode(c + 32)
    else if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45 || c === 47) out += chunk[i]!
    else return chunk.split(/([/-])/).map(part => (part === '/' || part === '-' ? part : foldText(part))).join('')
  }
  return out
}

/** Which of a chunk's words follow a mark between two vowels. */
function wordsAfterMark(chunk: string): Set<number> {
  const at = new Set<number>()
  let count = 0
  for (const part of chunk.split(VOWEL_MARK)) {
    if (count)
      at.add(count)
    count += foldWords(part).length
  }
  return at
}

/** The text with a range such as `2 - 8` as `2-8`. */
export function joinSpacedRange(text: string): string {
  if (!text.includes(' - ') && !text.includes('\u2013'))
    return text
  return text.replace(SPACED_RANGE, (typed, from: string, letter: string, to: string) => {
    const span = Number.parseInt(to, 10) - Number(from)
    return span > 0 && span <= MAX_SPACED_RANGE ? `${from}${letter}-${to}` : typed
  })
}

/** The text with the words in one that a mark between two vowels parts (`joinVowelMarks`). */
export function withoutVowelMarks(text: string): string {
  return text.split(VOWEL_MARK).join('')
}

export function tokenize(raw: string): TokenizedQuery {
  const len = raw.length
  const lastCode = len > 0 ? raw.charCodeAt(len - 1) : 0
  const endsWithSpace = len > 0 && (
    lastCode === 32 || lastCode === 44 || lastCode === 59 || lastCode === 9 || lastCode === 10 || lastCode === 13
    || (lastCode >= 0x80 && ENDS_IN_SEPARATOR.test(raw))
  )
  const segments = (raw.includes('(') ? raw.replace(LISTED_FLATS, '') : raw).replace(NUMBERED_STREET, ' ').split(SEGMENT_END)
  const tokens: Token[] = []

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = joinSpacedRange(segments[segmentIndex]!).replace(SPACED_SLASH, '/')
    if (!segment) continue
    const pieces = segment.split(WHITESPACE).flatMap(piece => piece.includes('-') ? piece.split(WORD_AFTER_COMPOUND) : [piece])
    for (let pi = 0; pi < pieces.length; pi++) {
      const piece = pieces[pi]!
      if (!piece)
        continue
      let chunk = piece.replace(SIGNED_NUMBER, '').replace(ORDINAL_DOT, '')
      if (chunk.charCodeAt(0) === 35 /* '#' */) {
        tokens.push({ text: '#', raw: '#', shape: 'sign', segment: segmentIndex, index: tokens.length, partial: false })
        let h = 1
        while (h < chunk.length && chunk.charCodeAt(h) === 35) h++
        chunk = chunk.slice(h)
        if (!chunk)
          continue
      }
      if ((chunk.includes('-') || chunk.includes('/')) && COMPOUND.test(chunk)) {
        tokens.push({ text: foldCompound(chunk), raw: chunk, shape: 'compound', segment: segmentIndex, index: tokens.length, partial: false })
        continue
      }
      const words = GROUND_FLOOR.test(chunk) ? ['rc'] : foldWords(chunk)
      if (words.length === 1) {
        const word = words[0]!
        tokens.push({ text: word, raw: chunk, shape: shapeOf(word), segment: segmentIndex, index: tokens.length, partial: false, ...(OPENS_NAME.test(chunk) ? { opensName: true } : {}) })
      }
      else {
        const piece = words.length === 2 && NUMBER_PIECE.test(chunk) ? chunk.toLowerCase() : undefined
        const hyphened = words.length === 2 && LETTERED_NUMBER.test(chunk)
        const afterMark = words.length > 1 && VOWEL_MARK.test(chunk) ? wordsAfterMark(chunk) : undefined
        for (let wi = 0; wi < words.length; wi++) {
          const word = words[wi]!
          tokens.push({ text: word, raw: word, shape: shapeOf(word), segment: segmentIndex, index: tokens.length, partial: false, ...(wi === 0 && OPENS_NAME.test(chunk) ? { opensName: true } : {}), ...(wi === 0 && piece ? { piece } : {}), ...(wi === 1 && hyphened ? { hyphened } : {}), ...(afterMark?.has(wi) ? { afterMark: true } : {}) })
        }
      }
    }
  }

  if (tokens.length > 0 && !endsWithSpace)
    tokens[tokens.length - 1]!.partial = true

  return { raw, tokens, segments: segments.length, endsWithSpace }
}
