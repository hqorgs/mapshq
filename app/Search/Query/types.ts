/**
 * Query parsing types (#47): a raw typeahead string becomes tokens, and each
 * token gets candidate classes with a confidence under one country profile.
 */

/** What a token can be. */
export type TokenClass = 'number' | 'postcode' | 'unit' | 'streetType' | 'regionCode' | 'word'

/** The written shape of a token, independent of any country. */
export type TokenShape =
  /** Letters only. */
  | 'word'
  /** Digits only. */
  | 'number'
  /** Letters and digits mixed (`12a`, `sw1a`, `1012ab`). */
  | 'alnum'
  /** Joined by `/` or `-` (`12/3`, `12-14`, `00-950`, `L-1234`). */
  | 'compound'
  /** The `#` unit sign. */
  | 'sign'

export interface Token {
  /** Folded text (the shared normalizer); compounds keep their `/` or `-`. */
  text: string
  /** The text as typed. */
  raw: string
  shape: TokenShape
  /** Comma-separated segment the token is in, from 0. */
  segment: number
  /** Position in the token list. */
  index: number
  /** The last token of an input that does not end in whitespace or a comma: still being typed. */
  partial: boolean
  /** A letter written as part of the word after it (`'s-Gravenhage`), so never a house number's. */
  opensName?: boolean
  /** On the first of the words the fold made of one typed piece that may be a house number (`4.1`, `s/n`): that piece, in small letters (`joinNumberParts`). */
  piece?: string
  /** Written to the word before it with only a mark between two vowels: the `olani` of `Kapiʻolani` (`joinVowelMarks`). */
  afterMark?: true
  /** A letter written to the number before it with a hyphen: the `A` of `111-A` (#422). */
  hyphened?: true
}

export interface TokenizedQuery {
  raw: string
  tokens: Token[]
  /** Number of comma-separated segments. */
  segments: number
  /** The input ends in whitespace or a comma, so the last token is complete. */
  endsWithSpace: boolean
}

/** A house number split into its number and what follows it. */
export interface HouseNumber {
  /** The leading digits: `12` for `12a`, `12/3`, `12 bis`, `12-14`. */
  number: string
  /** Everything after the digits, folded: `a`, `bis`, `/3`, `-14`, ` 1/2`. Empty when none. */
  suffix: string
  /**
   * The letter stood apart before the street's name (`12 B rue Pasteur`), where
   * it can also be the name's first: `1 A Philip Randolph Blvd`, `616 S Buffalo
   * St`. The street found decides (`numberOnStreet`).
   */
  apart?: true
}

export interface Candidate {
  class: TokenClass
  /** 0 to 1, comparable between the candidates of one query. */
  confidence: number
  /**
   * The normalized value: canonical street type, compact postcode, region
   * code (upper case), unit value, or the canonical form of a word.
   */
  value?: string
  /** For `number`. */
  houseNumber?: HouseNumber
  /**
   * For `unit`: whether the token is the designator (`apt`) or the value
   * after it (`5`). For `number`: `marker` for words such as `nr` that
   * announce a house number.
   */
  role?: 'designator' | 'value' | 'marker'
}

/** A token, or adjacent tokens read as one (`12 a`, `SW1A 2AA`, `p zza`), with its candidates. */
export interface ClassifiedToken {
  text: string
  raw: string
  shape: TokenShape
  segment: number
  /** Indices of the source tokens, first to last. */
  span: [number, number]
  partial: boolean
  /** Most likely first; ambiguous tokens carry more than one. */
  candidates: Candidate[]
}

export interface ClassifiedQuery {
  raw: string
  /** Country profile the classification used. */
  country: string
  tokens: ClassifiedToken[]
  segments: number
  endsWithSpace: boolean
}
