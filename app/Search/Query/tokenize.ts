/**
 * Query tokenizer (#47). Pure: folds with the shared normalizer, keeps
 * commas as segment boundaries, keeps house-number and postcode compounds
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
/** A letter that belongs to the word after it: `'s-Gravenhage`, `s-Gravenhage`, `'t`. */
const OPENS_NAME = /^(?:['’‘`][a-z]|[a-z]-[a-z]{2})/i
const ENDS_IN_SEPARATOR = /[\s,]$/u
const WHITESPACE = /\s+/u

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

export function tokenize(raw: string): TokenizedQuery {
  const len = raw.length
  const lastCode = len > 0 ? raw.charCodeAt(len - 1) : 0
  const endsWithSpace = len > 0 && (
    lastCode === 32 || lastCode === 44 || lastCode === 9 || lastCode === 10 || lastCode === 13
    || (lastCode >= 0x80 && ENDS_IN_SEPARATOR.test(raw))
  )
  const segments = raw.split(',')
  const tokens: Token[] = []

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    const segment = segments[segmentIndex]!
    if (!segment) continue
    const pieces = segment.split(WHITESPACE)
    for (let pi = 0; pi < pieces.length; pi++) {
      const piece = pieces[pi]!
      if (!piece)
        continue
      let chunk = piece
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
      const words = foldWords(chunk)
      if (words.length === 1) {
        const word = words[0]!
        tokens.push({ text: word, raw: chunk, shape: shapeOf(word), segment: segmentIndex, index: tokens.length, partial: false, ...(OPENS_NAME.test(chunk) ? { opensName: true } : {}) })
      }
      else {
        const piece = words.length === 2 && NUMBER_PIECE.test(chunk) ? chunk.toLowerCase() : undefined
        for (let wi = 0; wi < words.length; wi++) {
          const word = words[wi]!
          tokens.push({ text: word, raw: word, shape: shapeOf(word), segment: segmentIndex, index: tokens.length, partial: false, ...(wi === 0 && OPENS_NAME.test(chunk) ? { opensName: true } : {}), ...(wi === 0 && piece ? { piece } : {}) })
        }
      }
    }
  }

  if (tokens.length > 0 && !endsWithSpace)
    tokens[tokens.length - 1]!.partial = true

  return { raw, tokens, segments: segments.length, endsWithSpace }
}
