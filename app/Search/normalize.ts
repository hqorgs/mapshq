/**
 * The shared text fold (#31).
 *
 * One function folds every piece of searchable text: the build pipeline uses
 * it when it writes Tier 1 documents and the API uses it when it reads a
 * query, so indexed text and query text always meet in the same form and
 * nothing depends on the search engine's own locale handling.
 *
 * The output alphabet is ASCII `a-z`, `0-9` and single spaces, with no
 * leading or trailing space. Where it overlaps with ts-maps'
 * `normalizePlaceText` (Latin text that decomposes to ASCII) the two agree.
 */

/**
 * Bump whenever `foldText` changes its output for any input. Every release
 * manifest records the version it was built with, and the API refuses a
 * release folded by a different version (`assertNormalizationVersion`).
 */
export const NORMALIZATION_VERSION = 1

/**
 * Punctuation that separates tokens. `foldText` turns these (and every other
 * character outside the output alphabet) into a space; the engine schema
 * declares the same set as token separators so both sides split alike.
 */
export const TOKEN_SEPARATORS = ['-', '/', '\'', '.', ','] as const

/**
 * Upper bound on how much `foldText` can lengthen its input, as output
 * characters per input UTF-16 code unit. Compatibility decomposition is the
 * only source of growth (`㎯` becomes `rad s2`); the letter maps below never
 * produce more than two characters per letter.
 */
export const FOLD_EXPANSION_LIMIT = 6

/**
 * Letters that Unicode decomposition leaves alone, written the way the
 * launch countries spell them in plain ASCII. Keys are lower case: the map
 * is applied after lower-casing.
 */
const LETTERS: Record<string, string> = {
  'ß': 'ss', // German
  'ł': 'l', // Polish
  'ø': 'o', // Danish, Norwegian, Faroese
  'æ': 'ae', // Danish, Norwegian, Faroese, Icelandic
  'œ': 'oe', // French
  'đ': 'd', // Croatian, Serbian Latin
  'ð': 'd', // Icelandic, Faroese
  'þ': 'th', // Icelandic
  'ı': 'i', // dotless i
  'ħ': 'h',
  'ŧ': 't',
  'ŋ': 'n',
  'ĸ': 'k',
}

/**
 * Serbian Cyrillic to Serbian Latin, folded the same way the Latin script
 * folds (`ђ` and `đ` both become `d`, `ч` and `č` both become `c`), so a
 * street indexed from one script is found by a query typed in the other.
 * Letters used by neighbouring Cyrillic alphabets are included so that no
 * Cyrillic text folds to nothing.
 */
const CYRILLIC: Record<string, string> = {
  'а': 'a',
  'б': 'b',
  'в': 'v',
  'г': 'g',
  'д': 'd',
  'ђ': 'd',
  'е': 'e',
  'ж': 'z',
  'з': 'z',
  'и': 'i',
  'ј': 'j',
  'к': 'k',
  'л': 'l',
  'љ': 'lj',
  'м': 'm',
  'н': 'n',
  'њ': 'nj',
  'о': 'o',
  'п': 'p',
  'р': 'r',
  'с': 's',
  'т': 't',
  'ћ': 'c',
  'у': 'u',
  'ф': 'f',
  'х': 'h',
  'ц': 'c',
  'ч': 'c',
  'џ': 'dz',
  'ш': 's',
  // Beyond Serbian.
  'ѓ': 'g',
  'ќ': 'k',
  'ѕ': 'dz',
  'щ': 'sc',
  'ъ': '',
  'ы': 'y',
  'ь': '',
  'э': 'e',
  'ю': 'ju',
  'я': 'ja',
  'є': 'je',
  'і': 'i',
  'ґ': 'g',
}

/** Greek to Latin after ELOT 743, simplified; accents are already stripped. */
const GREEK: Record<string, string> = {
  'α': 'a',
  'β': 'v',
  'γ': 'g',
  'δ': 'd',
  'ε': 'e',
  'ζ': 'z',
  'η': 'i',
  'θ': 'th',
  'ι': 'i',
  'κ': 'k',
  'λ': 'l',
  'μ': 'm',
  'ν': 'n',
  'ξ': 'x',
  'ο': 'o',
  'π': 'p',
  'ρ': 'r',
  'σ': 's',
  'ς': 's',
  'τ': 't',
  'υ': 'y',
  'φ': 'f',
  'χ': 'ch',
  'ψ': 'ps',
  'ω': 'o',
}

/** Greek vowel pairs that read as one sound. */
const GREEK_PAIRS: Record<string, string> = {
  'ου': 'ou',
  'αυ': 'av',
  'ευ': 'ev',
}

const MARKS = /\p{M}+/gu

// Lookup table for ASCII 0..127: folded byte (a-z / 0-9), or 0 for any separator.
const ASCII_FOLD = new Uint8Array(128)
for (let c = 48; c <= 57; c++) ASCII_FOLD[c] = c // 0-9
for (let c = 65; c <= 90; c++) ASCII_FOLD[c] = c + 32 // A-Z -> a-z
for (let c = 97; c <= 122; c++) ASCII_FOLD[c] = c // a-z

// Reusable flat byte buffer for single-allocation ASCII folding.
let asciiBuf = Buffer.allocUnsafe(256)
function ensureAsciiBuf(len: number): Buffer {
  if (len > asciiBuf.length)
    asciiBuf = Buffer.allocUnsafe(Math.max(len, asciiBuf.length * 2))
  return asciiBuf
}

/**
 * Fold text for search: Unicode NFKD, strip combining marks, lower case,
 * transliterate the letters decomposition does not reach (including Serbian
 * Cyrillic and Greek), and turn every other character into a separator.
 * Runs of separators collapse to one space.
 *
 * Idempotent, pure, and free of locale-dependent behaviour.
 */
export function foldText(input: string): string {
  const len = input.length
  if (len === 0)
    return ''

  // Fast single-pass pure-ASCII path:
  // 1. Scan while the prefix is already folded (`[a-z0-9]` + single internal spaces).
  //    If the entire string is clean, return `input` directly with zero allocations.
  // 2. As soon as an uppercase letter or separator needs folding, copy the clean
  //    prefix into `asciiBuf` and finish folding into flat bytes in one pass.
  // 3. If any code unit >= 0x80 appears anywhere, fall back to the Unicode path.
  let prevSpace = true
  let dirtyAt = -1
  for (let i = 0; i < len; i++) {
    const c = input.charCodeAt(i)
    if (c >= 0x80) {
      dirtyAt = -2
      break
    }
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) {
      prevSpace = false
    }
    else if (c === 32 && !prevSpace) {
      prevSpace = true
    }
    else {
      dirtyAt = i
      break
    }
  }
  if (dirtyAt === -1) {
    if (!prevSpace)
      return input
    // Only a trailing space after an already-folded prefix.
    return input.slice(0, len - 1)
  }
  if (dirtyAt >= 0) {
    const buf = ensureAsciiBuf(len)
    let pos = dirtyAt
    for (let j = 0; j < dirtyAt; j++)
      buf[j] = input.charCodeAt(j)
    let space = prevSpace
    let isAscii = true
    for (let i = dirtyAt; i < len; i++) {
      const c = input.charCodeAt(i)
      if (c >= 0x80) {
        isAscii = false
        break
      }
      const mapped = ASCII_FOLD[c]!
      if (mapped !== 0) {
        buf[pos++] = mapped
        space = false
      }
      else if (!space) {
        buf[pos++] = 32
        space = true
      }
    }
    if (isAscii) {
      if (space && pos > 0)
        pos--
      return pos === 0 ? '' : buf.toString('latin1', 0, pos)
    }
  }

  const decomposed = input
    .normalize('NFKD')
    .toLowerCase()
    .normalize('NFKD')
    .replace(MARKS, '')

  const dLen = decomposed.length
  const buf = ensureAsciiBuf(dLen * 2)
  let pos = 0
  let space = true

  for (let i = 0; i < dLen; i++) {
    const code = decomposed.charCodeAt(i)
    if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
      buf[pos++] = code
      space = false
      continue
    }
    if (code >= 0x80) {
      const ch = decomposed[i]!
      // Greek vowel pairs (`ου`, `αυ`, `ευ`) only occur in the Greek block.
      if (code >= 0x03B1 && code <= 0x03C9 && i + 1 < dLen) {
        const pair = GREEK_PAIRS[ch + decomposed[i + 1]!]
        if (pair) {
          buf[pos++] = pair.charCodeAt(0)
          buf[pos++] = pair.charCodeAt(1)
          space = false
          i++
          continue
        }
      }
      const mapped = code >= 0x0400
        ? CYRILLIC[ch]
        : code >= 0x0370
          ? GREEK[ch]
          : LETTERS[ch]
      if (mapped !== undefined) {
        for (let m = 0; m < mapped.length; m++) {
          buf[pos++] = mapped.charCodeAt(m)
          space = false
        }
        continue
      }
    }
    if (!space) {
      buf[pos++] = 32
      space = true
    }
  }

  if (space && pos > 0)
    pos--
  return pos === 0 ? '' : buf.toString('latin1', 0, pos)
}

/** `foldText`, split into words. */
export function foldWords(input: string): string[] {
  const folded = foldText(input)
  return folded ? folded.split(' ') : []
}

/** Thrown when a release was folded by a different normalization version. */
export class NormalizationVersionError extends Error {
  readonly expected: number
  readonly actual: unknown

  constructor(actual: unknown, source: string) {
    super(`${source} was built with normalization version ${String(actual)}, this build folds with version ${NORMALIZATION_VERSION}`)
    this.name = 'NormalizationVersionError'
    this.expected = NORMALIZATION_VERSION
    this.actual = actual
  }
}

/**
 * Refuse data folded by another version of `foldText`. The manifest loader
 * (#39) calls this before a release is activated; queries folded by this
 * build would silently miss documents folded differently.
 */
export function assertNormalizationVersion(version: unknown, source = 'release'): void {
  if (version !== NORMALIZATION_VERSION)
    throw new NormalizationVersionError(version, source)
}
