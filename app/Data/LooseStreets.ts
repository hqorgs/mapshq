/**
 * The key a business's street and a register's are compared by (#408).
 *
 * People write `Rua de Timor`, `C. Real`, `Av. Dr. Sá Carneiro` and
 * `Iturribide Kalea`; the registers have `Rua Timor`, `Calle Real`, `Avenida
 * Doutor Sá Carneiro` and `Calle Iturribide`. By the search's own fold 42% of
 * Portugal's businesses, 60% of Spain's and 20% of Serbia's lay on no known
 * street, though it was there. The search copes, since it weighs words one by
 * one; a join needs one key.
 *
 * Only for names that are also near each other. The kind of street stays in
 * the key: `Largo de São João` is not `Rua de São João` round the corner.
 */

import type { CountryProfile } from '../Search/CountryProfile'
import { canonicalText } from '../Search/CountryProfile'
import { profileFor } from '../Search/profiles'

interface Rules {
  /** Articles, prepositions and titles: written or not. */
  dropped: ReadonlySet<string>
  /** One form for each word that is also shortened, and for the kinds of street the profile keeps apart. */
  forms: ReadonlyMap<string, string>
  /** The kind of street a register leaves out. */
  silent?: ReadonlySet<string>
  /** Registers put the family name first (`Via Capelli Carlo`): the order of the words says nothing. */
  anyOrder?: boolean
}

const words = (text: string): Set<string> => new Set(text.split(' '))
/** `general: gen gral` reads as "gen and gral are general". */
const forms = (lines: readonly string[]): Map<string, string> => new Map(lines.flatMap((line) => {
  const [form, shortened] = line.split(': ') as [string, string]
  return shortened.split(' ').map(word => [word, form] as const)
}))

/** Italy's numbers in a name, as words: `Via Venti Settembre`, `Corso Umberto Primo`; the place in the line is the number. */
const ITALIAN_NUMBERS = [
  'primo', 'due secondo', 'tre terzo', 'quattro quarto', 'cinque quinto', 'sei sesto', 'sette settimo', 'otto ottavo', 'nove nono', 'dieci decimo',
  'undici undicesimo', 'dodici dodicesimo', 'tredici tredicesimo', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove', 'venti ventesimo',
  'ventuno', 'ventidue', 'ventitre ventitreesimo', 'ventiquattro', 'venticinque', 'ventisei', 'ventisette', 'ventotto', 'ventinove', 'trenta', 'trentuno',
].map((word, i) => `${i + 1}: ${word}`)
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx', 'xxi', 'xxii', 'xxiii', 'xxiv', 'xxv', 'xxvi', 'xxvii', 'xxviii', 'xxix', 'xxx', 'xxxi'].map((word, i) => `${i + 1}: ${word}`)

const SPANISH: Rules = {
  dropped: words('de del la las los el lo l d les els dels en y e i a o as os da do das dos na dr dra doctor doctora don dona ing ingeniero prof profesor profesora lic licenciado'),
  forms: forms([
    'ctra: carr cr crta', 'cno: cam cami camino', 'pasaje: passatge ptge psje pje', 'urbanizacion: urb', 'poligono: pol',
    'san: s sant santo sto', 'santa: sta', 'general: gen gral', 'capitan: cap', 'comandante: cmte cdte', 'coronel: cnel', 'presidente: pdte pres', 'nuestra: ntra', 'senora: sra',
    'hermanos: hnos', 'francisco: fco', 'maria: ma m', 'alcalde: alc', 'arquitecto: arq', 'obispo: obpo', '1: 1o primero', '2: 2o segundo',
  ]),
}

const RULES: Readonly<Record<string, Rules>> = {
  ES: SPANISH,
  MX: SPANISH,
  PT: {
    dropped: words('de da do das dos d e a o as os dr dra doutor doutora dom dona eng engenheiro prof professor professora'),
    forms: forms([
      'sao: s santo sto', 'santa: sta', 'general: gen', 'almirante: alm', 'marechal: mal', 'capitao: cap', 'coronel: cel', 'comandante: cmdt cmte', 'visconde: visc', 'conselheiro: cons',
      'bispo: bpo', 'mestre: mte', 'presidente: pres', 'padre: pe', 'nossa: na', 'senhora: sra', 'senhor: sr', 'arquiteto: arq arquitecto', 'nova: nv', '1: 1o primeiro',
    ]),
  },
  IT: {
    dropped: words('di de del della delle dei degli dell dello d da dal dalla la il lo le l gli e ed dott dottor dottore ing ingegnere prof professor professore don'),
    forms: forms([
      ...ITALIAN_NUMBERS, ...ROMAN, 'localita: loc', 'santa: sta', 'san: s sant santo', 'generale: gen', 'capitano: cap', 'colonnello: col', 'monsignor: mons', 'cardinale: card cardinal', 'maresciallo: mar', 'fratelli: flli',
    ]),
    anyOrder: true,
  },
  // `Kralja Petra I` is the register's `Kralja Petra Prvog`; `i` is also the word for and.
  RS: { dropped: words('dr doktora prof profesora i prvog'), forms: forms(['svetog: sv', 'kralja: kr', 'kneza: kn', 'generala: gen', 'vojvode: vojv']), silent: words('ul ulica') },
  HR: { dropped: words('dr doktora prof profesora'), forms: forms(['svetog: sv svetoga', 'kralja: kr', 'kneza: kn', 'generala: gen', 'setaliste: set', 'obala: ob']), silent: words('ul ulica') },
}

/** How Italians shorten the kind of street a name opens with: `V. Aurelia`, `V.le Roma`, `P.zza Garibaldi`. */
const ITALIAN_KINDS: ReadonlyMap<string, string> = new Map([
  ['v', 'via'], ['v le', 'viale'], ['c so', 'corso'], ['p za', 'piazza'], ['p zza', 'piazza'], ['p le', 'piazzale'], ['l go', 'largo'], ['c da', 'contrada'],
])
/** What stands between a street's name and its number. */
const BEFORE_NUMBER = words('n nr num numero nro br broj bb')

/** Kinds of street by profile, as the canonical text has them. */
const kinds = new WeakMap<CountryProfile, ReadonlySet<string>>()
function kindsOf(profile: CountryProfile): ReadonlySet<string> {
  let found = kinds.get(profile)
  if (!found)
    kinds.set(profile, found = new Set(profile.streetTypes.values()))
  return found
}

/** The key of a street's name in `country`: the search's own fold, looser where registers and people differ most. */
export function looseStreetKey(country: string, street: string): string {
  const profile = profileFor(country)
  if (!profile)
    throw new Error(`No country profile for ${country}`)
  const canonical = canonicalText(street, profile)
  const rules = RULES[country.toUpperCase()]
  if (!rules)
    return canonical

  // `Via F.lli Cervi` is Fratelli Cervi's.
  let read = canonical.replace(/\bf lli\b/, 'fratelli').split(' ').filter(Boolean)
  if (country.toUpperCase() === 'IT') {
    const length = [2, 1].find(n => ITALIAN_KINDS.has(read.slice(0, n).join(' ')))
    if (length && read.length > length)
      read = [...canonicalText(ITALIAN_KINDS.get(read.slice(0, length).join(' '))!, profile).split(' '), ...read.slice(length)]
  }
  while (read.length > 1 && BEFORE_NUMBER.has(read.at(-1)!)) read.pop()
  read = read.map(word => rules.forms.get(word) ?? word)
  if (rules === SPANISH) {
    // `C. Real` is Calle Real, but the C-31 is a road.
    if (read.length > 1 && /^cl?$/.test(read[0]!) && !(read.length === 2 && /^\d+$/.test(read[1]!)))
      read = ['calle', ...read.slice(1)]
    // `Iturribide Kalea` is Calle Iturribide, and `Madariaga Etorbidea` Avenida Madariaga.
    const last = read.at(-1) === 'etorbidea' ? 'ave' : read.at(-1)
    if (read.length > 1 && (last === 'calle' || last === 'ave') && !kindsOf(profile).has(read[0]!))
      read = [last, ...read.slice(0, -1)]
  }
  if (rules.silent?.has(read[0]!))
    read = read.slice(1)
  const [first, ...rest] = read
  if (first === undefined)
    return canonical
  const opens = kindsOf(profile).has(first)
  const name = (opens ? rest : read).filter(word => !rules.dropped.has(word))
  // `Calle A` and `Calle D` keep the only letter they have, and a kind alone is no street.
  if (!name.length)
    return rest.length ? read.join(' ') : opens ? '' : canonical
  return [...opens ? [first] : [], ...rules.anyOrder ? name.toSorted() : name].join(' ')
}
