/**
 * The other ways people write a word of a street's name, which the street is
 * therefore indexed under too (#410).
 *
 * Mexico's towns have a Calle 14 Poniente, which signs and people shorten to
 * `14 Pte.`, and the registers of some villages do too. A query is asked in
 * another spelling only when nothing has the words it was typed with
 * (`shortWords.ts`), so `calle 14 pte puebla` found the villages of the state
 * and never the street in the city of Puebla.
 */

/** The quarters of a Mexican town: in full and as signs have them. */
const QUARTERS: ReadonlyArray<readonly [string, string]> = [['norte', 'nte'], ['oriente', 'ote'], ['poniente', 'pte']]
/** `Calle Primera`, `Calle 1ra` and `Calle 1a`. Not the fifth: a `quinta` is a country house as well. */
const ORDINALS: ReadonlyArray<readonly string[]> = [
  ['primera', '1ra', '1a'], ['segunda', '2da', '2a'], ['tercera', '3ra', '3a'], ['cuarta', '4ta', '4a'],
  ['sexta', '6ta', '6a'], ['septima', '7ma', '7a'], ['octava', '8va', '8a'], ['novena', '9na', '9a'], ['decima', '10ma', '10a'],
]
/** Names known by their short form, folded. */
const NAMES: Readonly<Record<string, readonly [string, string]>> = {
  PL: ['tysiaclecia', '1000 lecia'],
  SK: ['slovenskeho narodneho povstania', 'snp'],
}

function mexican(name: string): string[] {
  const words = name.split(' ')
  const readings = [words]
  for (const form of [0, 1] as const) {
    const quarters = words.map(word => QUARTERS.find(pair => pair[1 - form] === word)?.[form] ?? word)
    // A word alone behind the kind of street is its name: Calle Oriente.
    if (words.length > 2 && quarters.some((word, i) => word !== words[i]))
      readings.push(quarters)
  }
  const at = words.findIndex(word => ORDINALS.some(forms => forms.includes(word)))
  if (at >= 0) {
    for (const reading of [...readings])
      readings.push(...ORDINALS.find(forms => forms.includes(words[at]!))!.filter(form => form !== words[at]).map(form => reading.with(at, form)))
  }
  return readings.slice(1).map(reading => reading.join(' '))
}

const PH_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['epifanio de los santos ave', 'edsa'],
  ['north luzon expy', 'nlex'],
  ['south luzon expy', 'slex'],
]
const PH_PAIRED_INITIALS = /^(jp|tm|cp|mh|fb|ah|mj|ab) (.+)$/

function philippine(name: string): string[] {
  const out: string[] = []
  for (const [full, short] of PH_NAMES) {
    if (` ${name} `.includes(` ${full} `)) out.push(` ${name} `.replace(` ${full} `, ` ${short} `).trim())
    if (` ${name} `.includes(` ${short} `)) out.push(` ${name} `.replace(` ${short} `, ` ${full} `).trim())
  }
  const spaced = /^([a-z]) ([a-z]) (.+)$/.exec(name)
  if (spaced)
    out.push(`${spaced[1]}${spaced[2]} ${spaced[3]}`)
  const joined = PH_PAIRED_INITIALS.exec(name)
  if (joined)
    out.push(`${joined[1]![0]} ${joined[1]![1]} ${joined[2]}`)
  return [...new Set(out)].filter(form => form !== name)
}

/** The other spellings of a folded street name in `country`; none for most. */
export function streetSpellings(name: string, country: string): string[] {
  if (country === 'MX')
    return mexican(name)
  if (country === 'PH')
    return philippine(name)
  const pair = NAMES[country]
  if (!pair)
    return []
  const [full, short] = pair
  const swap = (from: string, to: string): string[] => ` ${name} `.includes(` ${from} `) ? [` ${name} `.replace(` ${from} `, ` ${to} `).trim()] : []
  return [...swap(full, short), ...swap(short, full)]
}
