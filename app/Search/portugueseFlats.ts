/**
 * Portuguese flats (#321, #351): a floor and a side. The register writes them
 * in capitals without the floor's sign (`3 ESQ`, `RC DTO`, `3 ESQ FT`), and
 * people write `3º Esq`, `R/C Dto` or `3.º esquerdo frente`. Half of the
 * country's 5.6 million addresses have one.
 */

/** A side in each of its forms, folded, by the register's; and as the post writes it. */
const SIDES: ReadonlyArray<{ own: string, written: string, forms: readonly string[] }> = [
  { own: 'dto', written: 'Dto', forms: ['dt', 'drt', 'dir', 'direito'] },
  { own: 'esq', written: 'Esq', forms: ['esqo', 'esquerdo'] },
  { own: 'ft', written: 'Frt', forms: ['fte', 'frt', 'frente'] },
  { own: 'tras', written: 'Trás', forms: ['traseiras'] },
  { own: 'centro', written: 'Centro', forms: ['ctr'] },
]
const OWN = new Map(SIDES.flatMap(({ own, forms }) => [own, ...forms].map(form => [form, own])))
const WRITTEN = new Map(SIDES.map(({ own, written }) => [own, written]))

/** The ground floor (`rés do chão`) and the basement (`cave`). */
const LOW_FLOORS: Readonly<Record<string, string>> = { rc: 'rc', rch: 'rc', cv: 'cv', cave: 'cv' }
const LOW_WRITTEN: Readonly<Record<string, string>> = { rc: 'R/C', cv: 'C/V' }

/** A house, block or entrance of a plot in front of the flat, by the short form the data has. */
const PARTS: Readonly<Record<string, { own: string, written: string }>> = {
  bloco: { own: 'bl', written: 'Bloco' }, bl: { own: 'bl', written: 'Bloco' },
  entrada: { own: 'ent', written: 'Entrada' }, ent: { own: 'ent', written: 'Entrada' },
  edificio: { own: 'ed', written: 'Edifício' }, ed: { own: 'ed', written: 'Edifício' },
  loja: { own: 'lj', written: 'Loja' }, lj: { own: 'lj', written: 'Loja' },
  casa: { own: 'casa', written: 'Casa' }, hab: { own: 'hab', written: 'Hab' }, fracao: { own: 'fracao', written: 'Fração' },
}

/** The highest floor: a larger number before another is no floor (`941 3`). */
const MAX_FLOOR = 40

/** A folded flat as the register has it: `3o esquerdo` and `3oesq` as `3 esq`, `cave` as `cv`. */
export function flatForm(folded: string): string {
  const words = folded.split(' ').flatMap((word) => {
    const [, floor, ordinal, rest] = /^(\d{1,3}|rch?|cv|cave)(o?)([a-z]*)$/.exec(word) ?? []
    // `3a` is a flat of its own, and so is a word that only begins like a floor.
    const [, letter, number] = /^([a-z])0*(\d+)$/.exec(word) ?? []
    if (letter)
      return [letter, number!]
    return floor && (!rest || ordinal || OWN.has(rest)) ? [floor, ...(rest ? [rest] : [])] : [word]
  })
  return words.filter(word => word !== 'andar').map((word, i) => LOW_FLOORS[word] ?? PARTS[word]?.own ?? OWN.get(word) ?? (i ? word.replace(/^0+(?=\d)/, '') : word)).join(' ')
}

/** A flat of the register as people write it: `3º Esq`, `R/C Dto`, `3º A`. A number alone may be a floor or a flat, and stays. */
export function flatAsWritten(unit: string): string {
  const [first = '', ...rest] = unit.trim().split(/\s+/)
  const part = PARTS[first.toLowerCase()]
  const word = (text: string): string => WRITTEN.get(text.toLowerCase()) ?? (/^\p{Lu}{3,}$/u.test(text) ? text[0] + text.slice(1).toLowerCase() : text)
  // `LJ A`, `LJ ESQ`: a shop has a letter or a side where it has no number (#411).
  if (part && rest[0] && (/^(?:\d.*|[a-z])$/i.test(rest[0]) || OWN.has(rest[0].toLowerCase())))
    return `${part.written} ${rest[0].length === 1 ? rest[0].toUpperCase() : word(rest[0])}${rest.length > 1 ? `, ${flatAsWritten(rest.slice(1).join(' '))}` : ''}`
  const low = LOW_WRITTEN[LOW_FLOORS[first.toLowerCase()] ?? '']
  const floor = low ?? (rest.length && /^\d{1,2}$/.test(first) && Number(first) <= MAX_FLOOR ? `${first}º` : word(first))
  return [floor, ...rest.map(word)].join(' ')
}
