/**
 * Names whose letters were read in the wrong encoding before the publisher wrote them down: `Rue de PrÃ©cy`, `CABUEÃ‘ES`,
 * `lâ€™Estrade`. Each letter was stored as two or three bytes (UTF-8) and every byte was then read as a letter of its own
 * (Windows-1252 or Latin-1), so the pairs are known exactly and can be read back.
 */

/** Letters and marks that appear in the names of the countries we build. */
const LETTERS = [
  ...Array.from({ length: 0x17F - 0xC0 + 1 }, (_, i) => 0xC0 + i).filter(c => c !== 0xD7 && c !== 0xF7),
  0x218, 0x219, 0x21A, 0x21B, // Romanian Ș ș Ț ț
  0xA0, 0xAA, 0xAB, 0xB0, 0xB4, 0xB7, 0xBA, 0xBB, // nbsp ª « ° ´ · º »
  0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, // dashes and quotes
]

/** Å and Ä before a space, a quote or a dash can be a name of its own (`Å’s`), so only signs no name has are read after them. */
const COULD_BE_MEANT = /^[^Ãâ][\u2013\u2014\u2018\u2019\u201C\u201D\u201A\u201E]$|^[ÅÄÈ]\u00A0$/

/** What is written, and the letter that was meant, longest first. */
export const WRONG_LETTERS: ReadonlyArray<readonly [string, string]> = (() => {
  const cp1252 = new TextDecoder('windows-1252')
  const pairs = new Map<string, string>()
  for (const code of LETTERS) {
    const letter = String.fromCodePoint(code)
    const bytes = new TextEncoder().encode(letter)
    for (const written of [cp1252.decode(bytes), String.fromCharCode(...bytes)]) {
      if (!COULD_BE_MEANT.test(written))
        pairs.set(written, code === 0xA0 ? ' ' : letter)
    }
  }
  // And a letter of Windows-1252 kept as the control character with its number: `SERRAT D\u0092EN PERAIRE`.
  for (let byte = 0x80; byte < 0xA0; byte++) {
    const letter = cp1252.decode(Uint8Array.of(byte))
    if (letter.charCodeAt(0) !== byte)
      pairs.set(String.fromCharCode(byte), letter)
  }
  return [...pairs].sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1))
})()

const chr = (text: string): string => [...text].map(c => `chr(${c.codePointAt(0)})`).join(' || ')

/** The second letters of the pairs, as a class: no name has one of them after `Ã`, `Â`, `Ä`, `Å`, `È` or `â`. */
const TWO = WRONG_LETTERS.filter(([w]) => w.length > 1)
const FIRST = [...new Set(TWO.map(([w]) => w[0]!))]
const SECOND = [...new Set(TWO.map(([w]) => w[1]!))]
const hex = (c: string): string => `\\x{${c.codePointAt(0)!.toString(16)}}`

/** A pattern (RE2) that a name with such letters matches; the names without them, nearly all, cost one test. */
export const WRONG_LETTERS_PATTERN = `[${FIRST.map(hex).join('')}][${SECOND.map(hex).join('')}]|[\\x{80}-\\x{9f}]`

/** SQL that reads the letters of `col` back. Written with `chr()`, since Bun escapes such letters in a raw string. */
export function readBackSql(col: string): string {
  const read = WRONG_LETTERS.reduce((sql, [written, letter]) => `replace(${sql}, ${chr(written)}, ${chr(letter)})`, col)
  return `CASE WHEN regexp_matches(${col}, '${WRONG_LETTERS_PATTERN}') THEN ${read} ELSE ${col} END`
}

/** The same for one name in memory. */
export function readBack(name: string): string {
  return WRONG_LETTERS.reduce((text, [written, letter]) => text.replaceAll(written, letter), name)
}
