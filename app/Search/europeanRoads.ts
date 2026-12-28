import { canonicalStreet } from './CountryProfile'
import { profileFor } from './profiles'

/**
 * The ways a numbered road is written in Spain, France, Italy, Portugal and
 * Romania (#405).
 *
 * A register has one of them, `Carretera N-340` or `En 125`, and people type
 * `N340`, `Carretera Nacional 340` or `Estrada Nacional 125`. A street is
 * indexed under the others, so no query has to be rewritten.
 */

interface Road {
  /** The road's code: `n`. A register may put dots in it, which fold to spaces: `R.D. 5` is `r d 5`. */
  code: string
  /** What stands for the code in full: `rte nationale`, as canonicalized. */
  full: string
  /** Other codes for it: `rn`. */
  codes?: readonly string[]
}
interface Country {
  /** A type word that only says it is a road: `ctra n 340` is `n 340`. */
  lead: string
  roads: readonly Road[]
  /** Provinces and regions have codes of their own (`CV-500`), behind the type word. */
  others?: RegExp
}

const COUNTRIES: Readonly<Record<string, Country>> = {
  ES: { lead: 'ctra|carretera', roads: [{ code: 'n', full: 'ctra nacional' }], others: /^(?:ctra|carretera) ([a-z]{1,3}) (\d{1,4}[a-z]?)(?= |$)/ },
  FR: { lead: 'rte|route', roads: [{ code: 'n', full: 'rte nationale', codes: ['rn'] }, { code: 'd', full: 'rte departementale', codes: ['rd', 'cd'] }] },
  IT: { lead: 'str|strada|via', roads: [{ code: 'ss', full: 'str statale' }, { code: 'sp', full: 'str provinciale' }, { code: 'sr', full: 'str regionale' }] },
  PT: { lead: 'estr|estrada', roads: [{ code: 'en', full: 'estr nacional', codes: ['n'] }, { code: 'er', full: 'estr regional' }, { code: 'em', full: 'estr municipal' }] },
  RO: { lead: 'str|strada|drumul|drum', roads: [{ code: 'dn', full: 'drumul national' }, { code: 'dj', full: 'drumul judetean' }, { code: 'dc', full: 'drumul comunal' }] },
}

const spaced = (code: string): string => [...code].join(' ?')

const RULES: Readonly<Record<string, readonly { find: RegExp, full: string, codes: readonly string[] }[]>> = Object.fromEntries(Object.entries(COUNTRIES).map(([country, { lead, roads }]) => [country, roads.map(({ code, full, codes = [] }) => {
  const adjective = full.split(' ').at(-1)!
  // One letter is a road's code in front or behind the type word only: in `poligono n 3` it is short for number.
  const letters = [code, ...codes].map(c => c.length === 1 ? `(?<=^|^(?:${lead}) )${c}(?= ?\\d)${c === 'd' ? '|d(?=\\d{2})' : ''}` : spaced(c)).join('|')
  return { find: new RegExp(`(?<=^| )(?:(?:${lead}) (?=${adjective} ))?(?:${letters}|${adjective}) ?(\\d{1,4}[a-z]?(?: \\d{1,2}$)?)(?= |$)`), full, codes: [code, ...codes] }
})]))

/** The other names of a folded street name that holds a numbered road of `country`: `ctra n 340` is `n340` and `ctra nacional 340`. */
export function europeanRoadForms(name: string, country: string): string[] {
  const out = new Set<string>()
  for (const { find, full, codes } of RULES[country] ?? []) {
    const found = find.exec(name)
    if (!found)
      continue
    const lead = new RegExp(`(?:^| )(?:${COUNTRIES[country]!.lead}) $`)
    const before = name.slice(0, found.index).replace(lead, found => found.startsWith(' ') ? ' ' : '')
    const after = name.slice(found.index + found[0].length)
    out.add(`${before}${full} ${found[1]}${after}`)
    for (const code of codes) {
      out.add(`${before}${code} ${found[1]}${after}`)
      out.add(`${before}${code}${found[1]}${after}`)
      // With dots, `S.S. 16`, as a search reads it: `E.R. 1` is `e rua 1` in Portugal.
      if (code.length === 2)
        out.add(canonicalStreet(`${before}${[...code].join(' ')} ${found[1]}${after}`, profileFor(country)!).name)
    }
  }
  const other = COUNTRIES[country]?.others?.exec(name)
  if (other)
    out.add(`${other[1]}${other[2]}${name.slice(other[0].length)}`)
  out.delete(name)
  return [...out]
}
