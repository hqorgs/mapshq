/**
 * House numbers with a part of their own (#292): the secondary buildings of
 * Switzerland (`4.1`), the building of a Latvian number (`2 k-1`, korpuss) and
 * the Spanish address without a number (`s/n`, sin número), which Mexico and
 * Portugal (sem número) write as well. The fold takes
 * them apart, and the last part alone would be taken for the house's number:
 * `Enkura iela 2 k-1` answered number 1. In Mexico and Portugal a house may
 * have a block and a lot instead (`Mz 5 Lote 9`, #294), and in Portugal a
 * number with a letter in front (`Casa 9`, `B9`, `C8 P5`, #321).
 *
 * Only countries whose profile says so write them (`CountryProfile.numberParts`):
 * elsewhere `s n` may be South and North, and `k` a street.
 */

import type { CountryProfile } from '../CountryProfile'
import type { Token, TokenizedQuery } from './types'
import { isCanadianRoadKind } from '../canadianRoads'
import { foldText } from '../normalize'
import { isRoadKind } from '../numberedRoads'
import { isDateNumber } from '../streetNumerals'
import { tokenize } from './tokenize'

/** An address without a number, as registers write it and as the store compares it. */
export const NO_NUMBER = 's-n'

const HOUSE = /^\d+[a-z]?$/
const BUILDING_WORD = /^(?:k|korp|korpuss)$/

const LOT = /^(?:(?:mza?|manz|manzana) ?(\d{1,4}[a-z]?|[a-z]) )?(?:lte?|lote) ?(\d{1,4}[a-z]?|[a-z])$/
/** Philippine block-and-lot numbers: `Blk 5 Lot 12`, `Block 5 Lot 12`, `B5 L12`, `Lot 12 Blk 5`, `Lot 12`. */
const PH_BLK_LOT = /^(?:(?:blk|block) ?(\d{1,4}[a-z]?|[a-z]) (?:lot|lt|l) ?(\d{1,4}[a-z]?|[a-z])|b ?(\d{1,4}[a-z]?) l ?(\d{1,4}[a-z]?)|(?:lot|lt) ?(\d{1,4}[a-z]?|[a-z]) (?:blk|block) ?(\d{1,4}[a-z]?|[a-z])|l ?(\d{1,4}[a-z]?) b ?(\d{1,4}[a-z]?)|lot ?(\d{1,4}[a-z]?))$/

/** Portugal's houses on a plot, folded: `casa 9`, `b9`, `c8 p5`. */
const PLOT_HOUSE = /^(?:casa \d{1,3}|[a-h]\d{1,3}(?: [a-z]\d{1,3})?)$/

/** A folded block and lot as they are compared (`mza 5 lt 9` -> `mz 5 lote 9`, `block 5 lt 12` / `lot 12 blk 5` / `b5 l12` -> `blk 5 lot 12`), or the text as it is. */
export function lotForm(folded: string): string {
  const ph = PH_BLK_LOT.exec(folded)
  if (ph) {
    const blk = ph[1] ?? ph[3] ?? ph[6] ?? ph[8]
    const lot = ph[2] ?? ph[4] ?? ph[5] ?? ph[7] ?? ph[9]
    return blk ? `blk ${blk} lot ${lot}` : `lot ${lot}`
  }
  const m = LOT.exec(folded)
  return m ? `${m[1] ? `mz ${m[1]} ` : ''}lote ${m[2]}` : folded
}

/** Whether a joined number has no digits in front to sort by: registers hold it as text. */
export function isVerbatimNumber(text: string): boolean {
  return text === NO_NUMBER || LOT.test(text) || PH_BLK_LOT.test(text) || PLOT_HOUSE.test(text)
}

/** The folded words a joined number may be typed as: `4 1` for `4.1`, `s n` for `s/n`. */
export function numberWords(number: string): string[][] {
  return (number === NO_NUMBER ? ['s n', 'sn', 'sin numero', 'sem numero'] : [foldText(number)]).map(form => form.split(' '))
}

/** How many tokens from `at` say that the house has no number: `s/n`, `sn`, `sin número` or `sem número`. */
function noNumberAt(tokens: readonly Token[], at: number): { length: number, text: string } | undefined {
  const token = tokens[at]!
  if ((token.text === 'sin' || token.text === 'sem') && tokens[at + 1]?.text === 'numero')
    return { length: 2, text: NO_NUMBER }
  return token.text === 'sn' ? { length: 1, text: NO_NUMBER } : token.piece?.startsWith('s') ? { length: 2, text: NO_NUMBER } : undefined
}

/** How many tokens from `at` are one house number, and that number; undefined when they are not. */
function numberAt(tokens: readonly Token[], at: number, profile: CountryProfile): { length: number, text: string } | undefined {
  const token = tokens[at]!
  // A street comes first in number-last countries; number-first countries (PH Blk/Lot) open with the number.
  if (at === 0 && profile.numberPosition !== 'first')
    return undefined
  switch (profile.numberParts) {
    case 'point':
      return token.piece && /^\d/.test(token.piece) ? { length: 2, text: token.piece } : undefined
    case 'none':
      return noNumberAt(tokens, at)
    case 'lot':
      if (profile.code === 'PH') {
        for (let length = Math.min(4, tokens.length - at); length > 0; length--) {
          const slice = tokens.slice(at, at + length)
          // Allow at most one comma inside `Blk 5, Lot 12`, never jumping further.
          if (slice.at(-1)!.segment > token.segment + 1)
            continue
          // Normalize hyphenated 3+ digit compounds (`Blk-105 Lot-120`, `Lot-120`) just like MX/PT.
          const text = slice.map(next => next.text.replace(/^([a-z]+)-(?=\d)/, '$1 ')).join(' ')
          if (PH_BLK_LOT.test(text)) {
            const form = lotForm(text)
            // Bare `Lot <N>` (without `Blk`/`Block`) must open its segment or follow a unit/marker,
            // so `Parking Lot 2, Ayala Ave, Makati` is not hijacked as a house number.
            if (form.startsWith('lot ') && at > 0) {
              const prev = tokens[at - 1]!
              const beforePrev = tokens[at - 2]
              const afterUnit = prev.segment === token.segment && (profile.units.has(prev.text) || profile.numberMarkers.has(prev.text))
              const afterUnitPair = beforePrev?.segment === token.segment && prev.segment === token.segment && profile.units.has(beforePrev.text)
              if (prev.segment === token.segment && !afterUnit && !afterUnitPair)
                continue
            }
            return { length, text: form }
          }
        }
        return undefined
      }
      for (let length = Math.min(4, tokens.length - at); length > 0; length--) {
        // `Mz-49 Lt-409` has the same words.
        const text = tokens.slice(at, at + length).map(next => next.text.replace(/^([a-z]+)-(?=\d)/, '$1 ')).join(' ')
        if (LOT.test(text))
          return { length, text: lotForm(text) }
      }
      // `SN, MZ 5 LOTE 9` is that lot.
      if (!tokens.slice(at + 1).some((_, i) => LOT.test(tokens.slice(at + 1 + i, at + 3 + i).map(next => next.text).join(' ')))) {
        const none = noNumberAt(tokens, at)
        if (none)
          return none
      }
      // Behind a number it is a part of that house (`unitTail.ts`), and before one a part of the street's name.
      if (profile.code !== 'PT' || tokens.slice(0, at).some(before => /^\d/.test(before.text)))
        return undefined
      // `Rua C8` and `Rua da Casa 9` have no other name.
      if (!tokens.slice(0, at).some(before => before.text.length > 1 && !profile.streetTypes.has(before.text) && !profile.openingTypes.has(before.text) && !/^d[aeo]s?$/.test(before.text)))
        return undefined
      for (const length of [2, 1]) {
        const taken = tokens.slice(at, at + length)
        const text = taken.map(next => next.text).join(' ')
        const after = tokens[at + length]
        if (taken.length === length && taken.every(next => next.segment === token.segment) && PLOT_HOUSE.test(text) && !(after?.segment === token.segment && /^\d{1,3}$/.test(after.text)))
          return { length, text }
      }
      return undefined
    case 'building': {
      const glued = /^(\d+[a-z]?)k-(\d{1,3})$/.exec(token.text)
      if (glued)
        return { length: 1, text: `${glued[1]} k-${glued[2]}` }
      const [building, number] = tokens.slice(at + 1, at + 3).filter(next => next.segment === token.segment)
      if (!building || !HOUSE.test(token.text))
        return undefined
      const short = /^k(\d{1,3})$/.exec(building.text)
      if (short)
        return { length: 2, text: `${token.text} k-${short[1]}` }
      return BUILDING_WORD.test(building.text) && number && /^\d{1,3}$/.test(number.text) ? { length: 3, text: `${token.text} k-${number.text}` } : undefined
    }
    default:
      return undefined
  }
}

/** The countries whose roads have numbers, and what comes before those. */
const ROAD_KINDS: Readonly<Record<string, (words: readonly string[]) => boolean>> = { US: isRoadKind, CA: isCanadianRoadKind }
/** `old north farm to market road 1960`. */
const MAX_KIND_WORDS = 6

/**
 * Where the number that belongs to the street's name is, after the type it
 * opens with (`calle 60`), in a country that numbers its streets, or after a
 * kind of road (`county road 210`) in one that writes house numbers first, or -1
 * (#298, #411).
 */
export function streetsOwnNumber(tokens: ReadonlyArray<Pick<Token, 'text' | 'segment'>>, from: number, profile: CountryProfile): number {
  const type = tokens[from]
  // A query that is only a flat, `apt 4b`, leaves no word for the street.
  if (!type)
    return -1
  const isKind = ROAD_KINDS[profile.code]
  if (isKind) {
    const at = tokens.findIndex((token, i) => i > from && i <= from + MAX_KIND_WORDS && token.segment === type.segment && /^\d{1,4}[a-z]?$/.test(token.text))
    return at > 0 && isKind(tokens.slice(from, at).map(({ text }) => profile.streetTypes.get(text) ?? text)) ? at : -1
  }
  const number = tokens[from + 1]
  return profile.numberedStreets && number && number.segment === type.segment && /^\d/.test(number.text)
    && (profile.streetTypes.has(type.text) || profile.openingTypes.has(type.text))
    ? from + 1
    : -1
}

/**
 * The query without the `#` that opens a house number (`Avenida Juárez #20`,
 * #298), where the number follows the street. After a house number it opens a
 * flat, and stays.
 */
export function dropNumberSign(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const { tokens } = query
  const at = profile.numberPosition === 'last' ? tokens.findIndex(token => token.shape === 'sign') : -1
  if (at < 1 || !/^\d/.test(tokens[at + 1]?.text ?? ''))
    return query
  const texts = tokens.slice(0, at).map(token => token.text)
  const own = streetsOwnNumber(tokens, 0, profile)
  if (texts.some((text, i) => /^\d/.test(text) && i !== own && !isDateNumber(texts, i, profile)))
    return query
  return { ...query, tokens: tokens.toSpliced(at, 1).map((token, index) => ({ ...token, index })) }
}

/** `N2676`, `W156N8480`, `G-4127`: the numbers of Wisconsin's counties, by the distance from their lines, and of Genesee County in Michigan. */
const GRID_NUMBER = /^(?:[nsew]\d{2,5}(?:[nsew]\d{2,5})?|g-?\d{4,5})$/

/** Whether a token that opens an American address is a number with its compass letter in front (#411), and a street follows. */
export function isGridNumber(text: string, next: string | undefined): boolean {
  return GRID_NUMBER.test(text) && !!next && /^[a-z]{2,}$|^\d+(?:st|nd|rd|th)$/.test(next)
}

/** `entre Calle 25 y 27`, `esquina con Hidalgo`: the streets a Mexican address lies between. */
const CROSS_STREET = /^(?:entre|entrecalles|esq|esquina)$/

/** The query without the part that names the cross streets, where the street and its number stand before it (#411). */
function withoutCrossStreets(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  if (profile.code !== 'MX')
    return query
  const { tokens } = query
  const at = tokens.findIndex((token, i) => i > 1 && CROSS_STREET.test(token.text))
  if (at < 0 || !tokens.slice(1, at).some(({ text }) => /^\d/.test(text)))
    return query
  const { segment } = tokens[at]!
  // The town has to follow: a line that ends here may still be about the corner.
  if (tokens.at(-1)!.segment === segment)
    return query
  return { ...query, tokens: tokens.filter((token, i) => i < at || token.segment !== segment).map((token, index) => ({ ...token, index })) }
}

/** Find the first multi-part or verbatim house number in `query`, or undefined. */
function findNumberParts(query: TokenizedQuery, profile: CountryProfile): { at: number, length: number, text: string } | undefined {
  if (!profile.numberParts)
    return undefined
  const { tokens } = query
  const start = profile.numberPosition === 'first' ? 0 : 1
  for (let i = start; i < tokens.length; i++) {
    const number = numberAt(tokens, i, profile)
    if (number)
      return { at: i, ...number }
  }
  return undefined
}

/** Such a number in a line as typed (`Enkura iela 2 k-1`, `Rua Nova B9`), or undefined. */
export function numberPartsIn(line: string, profile: CountryProfile): string | undefined {
  return findNumberParts(tokenize(line), profile)?.text
}

/** The query with such a number as one token. Any other query is returned as it is. */
export function joinNumberParts(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const found = findNumberParts(query, profile)
  if (!found)
    return query
  const { tokens } = query
  const taken = tokens.slice(found.at, found.at + found.length)
  const { piece: _piece, ...first } = taken[0]!
  const joined: Token = { ...first, text: found.text, raw: taken.map(token => token.raw).join(' '), shape: 'compound', partial: taken.at(-1)!.partial }
  return { ...query, tokens: tokens.toSpliced(found.at, found.length, joined).map((token, index) => ({ ...token, index })) }
}

/** The query without the sector of Bucharest (`Sector 3`), whose number is no house's (#411). */
function withoutSector(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  if (profile.code !== 'RO')
    return query
  const { tokens } = query
  const at = tokens.findIndex(({ text }, i) => i > 1 && (text === 'sector' || text === 'sectorul') && /^[1-6]$/.test(tokens[i + 1]?.text ?? ''))
  return at < 0 ? query : { ...query, tokens: tokens.toSpliced(at, 2).map((token, index) => ({ ...token, index })) }
}

/** The query with the letter that opens a later part of it written out: `Entrada por Río Guadarrama, C. Río Mesa, 1` has a calle (#411). */
function withOpeningTypes(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const { tokens } = query
  const typeAt = (i: number): string | undefined => {
    const { text, segment } = tokens[i]!
    const next = tokens[i + 1]
    return i > 0 && tokens[i - 1]!.segment !== segment && next?.segment === segment && /^[a-z]{2,}$/.test(next.text) ? profile.openingTypes.get(text) : undefined
  }
  return tokens.some((_, i) => typeAt(i)) ? { ...query, tokens: tokens.map((token, i) => ({ ...token, text: typeAt(i) ?? token.text })) } : query
}

/** A name with its number written to it: `Milana2`, `Hauptstraße5`. */
const GLUED_NUMBER = /^([a-z]{4,})(\d{1,3}[a-z]?)$/
/** Words before a number that is not the house's: `sector5`, `km12`, `block3`. */
const NUMBERED_PART: ReadonlySet<string> = new Set(['bloc', 'blok', 'block', 'bloque', 'colonia', 'departementale', 'etapa', 'halle', 'haus', 'kilometro', 'local', 'lote', 'manzana', 'nacional', 'nationale', 'provinciale', 'quartier', 'seccion', 'sector', 'sektor', 'statale', 'zona', 'zone'])

/**
 * The query with the house number apart from the name it is written to: `Trg
 * Kralja Milana2 Niš`. Only where no other number can be the house's, and
 * where the number follows the street. `calle5` and `ruta5` are called so.
 */
function withNumberApart(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  if (profile.numberPosition !== 'last')
    return query
  const { tokens } = query
  const at = tokens.findIndex(token => token.shape === 'alnum' && GLUED_NUMBER.test(token.text))
  if (at < 0 || tokens.some((token, i) => i !== at && /^\d/.test(token.text) && !profile.postcode.full.test(token.text.replace('-', ''))))
    return query
  const token = tokens[at]!
  const [, name, number] = GLUED_NUMBER.exec(token.text) as unknown as [string, string, string]
  if (NUMBERED_PART.has(name) || profile.units.has(name) || profile.numberMarkers.has(name) || profile.streetTypes.has(name) || isRoadKind([name]))
    return query
  const digits = token.raw.length - number.length
  return {
    ...query,
    tokens: tokens.toSpliced(at, 1, { ...token, text: name, raw: token.raw.slice(0, digits), shape: 'word', partial: false }, { ...token, text: number, raw: token.raw.slice(digits), shape: /[a-z]/.test(number) ? 'alnum' : 'number', opensName: undefined })
      .map((token, index) => ({ ...token, index })),
  }
}

/** The query with a flat's number whole where it has a point: the `1.71` of `4, lok 1.71`. */
function withWholeUnits(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  const at = query.tokens.findIndex(({ piece, segment }, i) => !!piece && /^\d/.test(piece) && query.tokens[i - 1]?.segment === segment && profile.units.has(query.tokens[i - 1]!.text))
  if (at < 0)
    return query
  const token = query.tokens[at]!
  return { ...query, tokens: query.tokens.toSpliced(at, 2, { ...token, text: token.piece!, raw: token.piece!, shape: 'alnum', piece: undefined }).map((token, index) => ({ ...token, index })) }
}

/** The query without what an address of its country says beside the street and the town, and with its street's type. */
export function tidied(query: TokenizedQuery, profile: CountryProfile): TokenizedQuery {
  return withOpeningTypes(withoutSector(withoutCrossStreets(withNumberApart(withWholeUnits(query, profile), profile), profile), profile), profile)
}
