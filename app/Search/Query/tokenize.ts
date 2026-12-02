/**
 * Query tokenizer (#47). Pure: folds with the shared normalizer, keeps
 * commas as segment boundaries, keeps house-number and postcode compounds
 * (`12/3`, `12-14`, `00-950`, `L-1234`) whole, and records whether the last
 * token is still being typed.
 */

import type { Token, TokenizedQuery, TokenShape } from './types'
import { foldText, foldWords } from '../normalize'

/** Digits (optionally lettered) joined by `/` or `-`, or a country prefix on a postcode. */
const COMPOUND = /^(?:\d+[a-z]?(?:[/-]\d+[a-z]?)+|[a-z]{1,3}-\d{3,7})$/i
const ENDS_IN_SEPARATOR = /[\s,]$/u
const WHITESPACE = /\s+/u

function shapeOf(text: string): TokenShape {
  if (/^\d+$/.test(text))
    return 'number'
  if (/^[a-z]+$/.test(text))
    return 'word'
  return 'alnum'
}

/** Fold a compound piece by piece so its separators survive. */
function foldCompound(chunk: string): string {
  return chunk.split(/([/-])/).map(part => (part === '/' || part === '-' ? part : foldText(part))).join('')
}

export function tokenize(raw: string): TokenizedQuery {
  const endsWithSpace = ENDS_IN_SEPARATOR.test(raw)
  const segments = raw.split(',')
  const tokens: Token[] = []

  const push = (text: string, chunk: string, shape: TokenShape, segment: number): void => {
    tokens.push({ text, raw: chunk, shape, segment, index: tokens.length, partial: false })
  }

  segments.forEach((segment, segmentIndex) => {
    for (const piece of segment.split(WHITESPACE)) {
      if (!piece)
        continue
      let chunk = piece
      if (chunk.startsWith('#')) {
        push('#', '#', 'sign', segmentIndex)
        chunk = chunk.replace(/^#+/, '')
        if (!chunk)
          continue
      }
      if (COMPOUND.test(chunk)) {
        push(foldCompound(chunk), chunk, 'compound', segmentIndex)
        continue
      }
      const words = foldWords(chunk)
      for (const word of words)
        push(word, words.length === 1 ? chunk : word, shapeOf(word), segmentIndex)
    }
  })

  const last = tokens.at(-1)
  if (last && !endsWithSpace)
    last.partial = true

  return { raw, tokens, segments: segments.length, endsWithSpace }
}
