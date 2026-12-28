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
import { isGivenName } from '../Search/givenNames'
import { profileFor } from '../Search/profiles'

interface Rules {
  /** Articles, prepositions and titles: written or not. */
  dropped: ReadonlySet<string>
  /** One form for each word that is also shortened, and for the kinds of street the profile keeps apart. */
  forms: ReadonlyMap<string, string>
  /** The kind of street a register leaves out. */
  silent?: ReadonlySet<string>
  /**
   * The order of the words says nothing: of the name's, where registers put the family name first (`Via
   * Capelli Carlo`), or of all, where the kind of street stands on either side (`W 38th Ave`, `38 Avenue W`).
   */
  anyOrder?: 'name' | 'all'
  /** The name as written, before the fold takes its marks away. */
  reads?: (street: string) => string
  /** One spelling of a word that is written in Latin letters in more than one way. */
  spells?: (word: string) => string
  /**
   * First names besides the search's own list (`givenNames.ts`). In a country with this a first name, an
   * initial or a ruler's number before the family name says nothing: Juliusza Słowackiego's street is
   * Słowackiego, and `J. Kráľa` that of Janko Kráľ.
   */
  firstNames?: ReadonlySet<string>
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

/** `1ra`, `3er` and `14va` are the first, the third and the fourteenth; `22 A` is one name beside 22. */
const readsMexican = (street: string): string => street.replace(/\bP\.\s?[º°o]\.?(?=\s)/gi, 'Paseo').replace(/\bblvrd\b/gi, 'Blvd').replace(/\b(\d+)(?:ra|er|ro|da|do|ta|to|ma|mo|va|vo|na|no)\b\.?/gi, '$1').replace(/\b(\d+)[ -]+([a-df-hj-m])\b(?!\.)/gi, '$1$2')
/**
 * Mexico's registers say Calle San Gonzalo and people San Gonzalo, and the quarter of a town is written
 * `Nte.`, `Ote.` or `Pte.`.
 */
const MEXICAN: Rules = {
  dropped: SPANISH.dropped,
  forms: new Map([...SPANISH.forms, ...forms([
    'norte: nte', 'oriente: ote', 'poniente: pte pon', 'ciudad: cd', 'hacienda: hda', '1: primera', '2: segunda', '3: tercera tercero tercer', '4: cuarta cuarto', '5: quinta quinto', '6: sexta sexto',
    '7: septima septimo', '8: octava octavo', '9: novena noveno', '10: decima decimo',
  ])]),
  silent: words('calle'),
  reads: readsMexican,
  spells: word => word.replace(/z/g, 's').replace(/v/g, 'b').replace(/y/g, 'i'),
}

/** `St John's Road` is St Johns Road, and `64 Trinity Road 62` the houses 62 to 64 of Trinity Road. */
const readsBritish = (street: string): string => street.replace(/(\p{L})['’`]s\b/giu, (_, last: string) => /s/i.test(last) ? last : `${last}s`).replace(/^\s*\d+[a-z]?[\s,-]+(?=\p{L}[\p{L}.]*\s+\p{L})/iu, '')
const BRITISH_WORDS = ['north: n', 'south: s', 'east: e', 'west: w', 'green: grn', 'way: wy', 'meadow: mdw', 'meadows: mdws', 'centre: center ctr']

/** Greek in Latin letters: `Chrisostomou Smirnis` is Chrysostomou Smyrnis, `Auxentiou` Afxentiou, `Irakliou` Irakleiou. */
function spellsGreek(word: string): string {
  return word.replace(/ou/g, 'U').replace(/([aei])[uv]/g, '$1f').replace(/ei|oi|y/g, 'i').replace(/ai/g, 'e').replace(/U/g, 'u')
    .replace(/ph|v/g, 'f').replace(/th/g, 'T').replace(/ch|kh/g, 'h').replace(/ks/g, 'x').replace(/c/g, 'k').replace(/([a-z])\1/gi, '$1')
}
const GREEK: Rules = {
  dropped: words('odos ave avenue st street leof kai and tou tis ton nou sok sokak sokagi cad caddesi'),
  forms: forms([
    'ag: agiou agias agios agia agion ayiou ayia ayias ayios ay', 'elevtheriou: el elevth eleftheriou elefth', 'georgiou: geor geo', 'charilaou: char', 'ethnikis: eth', 'stratigou: sgou strat strig',
    'konstantinou: kon konst', 'grigoriou: grig', 'dimitriou: dim', 'ioannou: ioan', 'nikolaou: nik', 'vasileos: vas', 'archiepiskopou: arch archiep arh archbishop', 'papandreou: papandr', 'makariou: makarios', 'g: iii 3',
  ]),
  anyOrder: 'all',
  spells: spellsGreek,
}

/** Bulgarian in Latin letters: `Maritsa` and `Marica`, `Lyapchev` and `Ljapcev`, `Dimitur` and `Dimitar`. */
const spellsBulgarian = (word: string): string => word.replace(/sht/g, 'st').replace(/([scz])h/g, '$1').replace(/ts/g, 'c').replace(/ks/g, 'x').replace(/w/g, 'v').replace(/[yj]/g, 'i').replace(/u/g, 'a').replace(/([a-z])\1+/g, '$1')

const DIRECTION = '(?:[nsew]|[ns][ew])'
/** What stands behind a street's kind and direction: a floor or a room, `Research Dr 5th`, `Union Ave W C12`, `Bragg St A`. */
const ROOM_AFTER = new RegExp(`^(\\S+ (?:.+ )?(?:st|ave|blvd|dr|rd|ln|way|pkwy|pl|hwy|ct)(?: ${DIRECTION})?) (?:\\d+(?:st|nd|rd|th)|[a-z]{1,2}\\d+[a-z]?|[abcdf])$`)
const HIGHWAY = new RegExp(`^(?:(${DIRECTION}) )?(?:(?:us|state) )?(?:hwy|rte) (\\d+[a-z]?)(?: (${DIRECTION}))?$`)
/**
 * The key of an American street's match key (`usStreetMatcher`): a highway by its number, since `US-60`, `State
 * Rte 60` and `Highway 60` in one place are one road, with its direction behind it, and no room.
 */
export function looseAmericanKey(key: string): string {
  // `FM1825` is Farm to Market Road 1825.
  const street = key.replace(ROOM_AFTER, '$1').replace(/\b([fr]m)(\d)/, '$1 $2')
  const highway = HIGHWAY.exec(street)
  return highway ? ['hwy', highway[2], highway[3] ?? highway[1]].filter(Boolean).join(' ') : street
}

/** Canada's highways by province, `NS-6` and `BC-95`, and French and English kinds of one street: `Knowlton Rd`, Chemin de Knowlton. */
const readsCanadian = (street: string): string => street.replace(/^\s*(?:AB|BC|MB|NB|NL|NS|ON|PE|PEI|QC|SK|YT)[- ](?=\d+\b)/i, 'Highway ').replace(/\b([NS])[. ]+([EWO])\b\.?/gi, '$1$2').replace(/\bside ?road\b/i, 'Side Road')

/** `Štúrova` is Ľ. Štúra's street, and `Starčevićeva` Ante Starčević's. */
const possessor = (word: string): string => word.length > 6 ? word.replace(/(?:ov|(?<=ic)ev)a$/, 'a') : word
/** The number a line has before the house's: `Bezděčín ev. č. 10`. */
const OTHER_NUMBER = /\s+(?:ev\.?\s*)?č\.?\s*(?:p|e|ev)?\.?$/iu

const RULES: Readonly<Record<string, Rules>> = {
  GB: { dropped: new Set(), forms: forms(BRITISH_WORDS), reads: readsBritish },
  // `Leeson Street Upper` is Upper Leeson Street.
  IE: { dropped: new Set(), forms: forms(BRITISH_WORDS), reads: readsBritish, anyOrder: 'all' },
  GR: GREEK,
  CY: GREEK,
  BG: {
    dropped: words('ul ulica ulitsa st str street no bl'),
    forms: forms(['blvd: bul bulevard boulevard']),
    anyOrder: 'all',
    // The fold has no letter for this one.
    reads: street => street.replace(/ъ/g, 'а').replace(/Ъ/g, 'А'),
    spells: spellsBulgarian,
  },
  CA: {
    dropped: words('de du des la le les l d'),
    forms: forms(['hwy: rte route', 'rd: ch chemin', 'st: rue', 'way: wy', 'cres: cr', 'private: pvt']),
    anyOrder: 'all',
    reads: readsCanadian,
    spells: word => word.replace(/^(\d+)(?:st|nd|rd|th|e|re|er)$/, '$1'),
  },
  // `Real 5` is number 5 of the Calle Real.
  ES: { ...SPANISH, silent: words('calle') },
  MX: MEXICAN,
  // `ul. Mokra` is the register's Mokra, and `Plac Wolności` stands there as `ul. Plac Wolności` too.
  PL: {
    dropped: words('ul im imienia i gen generala marsz marszalka ks ksiedza pralata prez prezydenta plk pulkownika pplk podpulkownika bp biskupa abp arcybiskupa kard kardynala prym prymasa kpt kapitana mjr majora por porucznika rtm rotmistrza dr doktora prof profesora krola hetmana'),
    forms: forms(['swietego: sw swietej', 'nad: n']),
    anyOrder: 'all',
    reads: street => street.replace(/\b1000[- ]?lecia\b/i, 'Tysiąclecia'),
    firstNames: words('stanislawa tadeusza wladyslawa stefana mikolaja bogdana romana jaroslawa leopolda lucjana ludwika marii marcina mieczyslawa michala pawla piotra stanislawy tomasza wincentego witolda wojciecha zygmunta bronislawa edwarda eugeniusza feliksa ignacego kornela krzysztofa macieja maksymiliana rafala ryszarda seweryna teofila walerego zofii janusza jacka hugo olgi heleny'),
  },
  // `Hlavná` is Hlavná ulica, and `Námestie SNP` that of the Slovak national uprising.
  SK: {
    dropped: words('ul gen generala dr doktora prof profesora akademika armadneho arm kpt kapitana mjr majora plk plukovnika'),
    forms: forms(['svateho: sv svatej', 'hrdinov: hrd', 'sidlisko: sidl', 'sovietskych: sov', 'ceskoslovenskej: csl cs']),
    anyOrder: 'all',
    spells: possessor,
    reads: street => street.replace(OTHER_NUMBER, '').replace(/\bslov(?:enského|\.)?\s*n[aá]r(?:odného|\.)?\s*povstania\b/iu, 'SNP'),
    firstNames: words('milana rastislava stefana ferka frana fr vl vladimira ignaca ludo luda svetozara janka ferdisa pavla petra jonasa samuela imre juliusa alexandra viliama ivana eleny ludvika hurbana orszagha marothy tomasa'),
  },
  // `Pikk 70` is Pikk tänav, whose kind people leave out; Pikk tee stays apart.
  EE: {
    dropped: words('tn'),
    forms: new Map(),
    firstNames: words('juri eduard villem paul lydia friedrich robert reinhold carl johann voldemar anton hansen august wilhelm jakob jaan kristjan karl marie juhan gustav adolf'),
  },
  PT: {
    dropped: words('de da do das dos d e a o as os dr dra doutor doutora dom dona eng engenheiro prof professor professora'),
    forms: forms([
      'sao: s santo sto', 'santa: sta', 'general: gen', 'almirante: alm', 'marechal: mal', 'capitao: cap', 'coronel: cel', 'comandante: cmdt cmte', 'visconde: visc', 'conselheiro: cons',
      'bispo: bpo', 'mestre: mte', 'presidente: pres presid', 'comendador: comend', 'conego: cong', 'padre: pe', 'nossa: na', 'senhora: sra', 'senhor: sr', 'arquiteto: arq arquitecto', 'nova: nv', '1: 1o primeiro',
    ]),
  },
  IT: {
    dropped: words('di de del della delle dei degli dell dello d da dal dalla la il lo le l gli e ed dott dottor dottore ing ingegnere prof professor professore don'),
    forms: forms([
      ...ITALIAN_NUMBERS, ...ROMAN, 'localita: loc', 'santa: sta', 'san: s sant santo', 'generale: gen', 'capitano: cap', 'colonnello: col', 'monsignor: mons', 'cardinale: card cardinal', 'maresciallo: mar', 'fratelli: flli',
    ]),
    anyOrder: 'name',
  },
  // `Kralja Petra I` is the register's `Kralja Petra Prvog`; `i` is also the word for and.
  // `Osječka ul.` is the register's Osječka.
  RS: { dropped: words('ul ulica dr doktora prof profesora generala gen i prvog'), forms: forms(['svetog: sv', 'kralja: kr', 'kneza: kn', 'vojvode: vojv']), silent: words('ul ulica'), firstNames: new Set(), spells: possessor },
  HR: {
    dropped: words('ul ulica dr doktora prof profesora generala gen bana kap kapetana'),
    forms: forms(['svetog: sv svetoga', 'kralja: kr', 'kneza: kn', 'setaliste: set', 'obala: ob', 'hrvatske: hrv', 'ave: av']),
    spells: possessor,
    silent: words('ul ulica'),
    firstNames: words('rudera augusta eugena ignjata janka frane marka matije silvija'),
  },
  // `Lidická` is Lidická třída, and `Bezděčín ev. č. 10` has the number of a cottage.
  CZ: {
    silent: words('ul tr'),
    dropped: words('ul tr gen generala dr doktora prof profesora kpt kapitana mjr majora plk plukovnika'),
    forms: forms(['ceskoslovenske: cs csl', 'dukelskych: dukel', 'predmesti: predm', 'svateho: sv svate']),
    reads: street => street.replace(OTHER_NUMBER, ''),
    spells: possessor,
    firstNames: words('bohuslava antonina milady aloise bedricha karoliny vitezslava jar jiriho bozeny jaroslava'),
  },
  // `Principala` is Strada Principală, and `Str. Calea Călărașilor` Calea Călărașilor.
  RO: {
    dropped: words('str sat gen general generalul'),
    silent: words('str'),
    forms: forms(['gheorghe: gh ghe', 'sfantul: sf']),
    reads: street => street.replace(/\bb-?dul\b\.?|\bbld\b\.?/i, 'Bulevardul').replace(/\s+(?:bl|num[aă]rul)\.?$/iu, ''),
  },
  // Maltese and English side by side: `Carmel Str` is Triq Carmel, and `St. Lucija` Santa Luċija.
  MT: {
    silent: words('triq'),
    dropped: words('triq tr tariq il l ix it in is id ir iz ta'),
    forms: forms(['san: st saint santa santu']),
    reads: street => street.replace(/\s+(?:street|str|st)\.?$/i, ''),
  },
  // English, Tagalog and Spanish side by side: `Kalye Mabini` is Mabini Street, `Gen. Luna St` General Luna Street (#406).
  PH: {
    dropped: words('de del dela la las los el ng sa cor general president senator governor colonel captain doctor dr dra engr engineer atty attorney fr sr jr'),
    forms: forms(['st: kalye calle', 'north: n', 'south: s', 'east: e', 'west: w']),
    anyOrder: 'all',
    reads: street => street.replace(/(\p{L})['’`]s\b/giu, (_, last: string) => /s/i.test(last) ? last : `${last}s`),
    spells: word => word.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1'),
    firstNames: new Set(),
  },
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

/** `V. Nováka` has an initial, and `V parku` and `K parku` are two streets. */
const INITIALS = /(?<![\p{L}\p{N}])(?!X)\p{Lu}\.\s?(?=\p{Lu})/gu
const PREPOSITIONS = words('k o s u v w z')

/** The words of a name without what stands before a family name: first names, initials and `III`. */
function withoutFirstNames(read: string[], rules: Rules, profile: CountryProfile): string[] {
  const kind = kindsOf(profile)
  const tells = read.findLastIndex(word => !rules.dropped.has(word) && !kind.has(word) && !/^(?:\d+|[ivx]+)$/.test(word))
  return read.filter((word, i) => i >= tells || kind.has(word) || PREPOSITIONS.has(word) || !(/^(?:[a-z]|[ivx]+)$/.test(word) || rules.firstNames!.has(word) || isGivenName(word, profile.languages)))
}

/**
 * Countries where a name without its kind is as good as one with it, if only one street near has it. Measured where
 * the register has the business's house: Mexico 90.3% within 150 m against 90.1% by the whole key, Portugal 92.5 and
 * 90.2, Spain 93.4 and 96.2, Poland 93.0 and 95.2, Canada 89.8 and 91.8. Not Italy, with 86.8 and 93.4.
 */
const BARE_NAMES = new Set(['MX', 'PT', 'ES', 'PL', 'CA'])

/** A street's key without the kind of street: `polvora` for `privada polvora`. Empty where a name alone tells too little. */
export function bareStreetKey(country: string, key: string): string {
  const profile = profileFor(country)
  if (!profile || !BARE_NAMES.has(country.toUpperCase()))
    return ''
  const kind = kindsOf(profile)
  const bare = key.split(' ').filter(word => !kind.has(word)).join(' ')
  return /\p{L}{3}/u.test(bare) ? bare : ''
}

/** The key of a street's name in `country`: the search's own fold, looser where registers and people differ most. */
export function looseStreetKey(country: string, street: string): string {
  const profile = profileFor(country)
  if (!profile)
    throw new Error(`No country profile for ${country}`)
  const rules = RULES[country.toUpperCase()]
  const plain = rules?.reads?.(street) ?? street
  const written = canonicalText(rules?.firstNames ? plain.replace(INITIALS, '') : plain, profile)
  const canonical = country.toUpperCase() === 'CA' ? written.replace(ROOM_AFTER, '$1') : written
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
  if (rules.firstNames)
    read = withoutFirstNames(read, rules, profile)
  if (rules.dropped === SPANISH.dropped) {
    // `C. Real` is Calle Real, but the C-31 is a road.
    if (read.length > 1 && /^cl?$/.test(read[0]!) && !(read.length === 2 && /^\d+$/.test(read[1]!)))
      read = ['calle', ...read.slice(1)]
    // `Iturribide Kalea` is Calle Iturribide, and `Madariaga Etorbidea` Avenida Madariaga.
    const last = read.at(-1) === 'etorbidea' ? 'ave' : read.at(-1)
    if (read.length > 1 && (last === 'calle' || last === 'ave') && !kindsOf(profile).has(read[0]!))
      read = [last, ...read.slice(0, -1)]
  }
  if (rules.anyOrder === 'all') {
    const name = read.filter(word => !rules.dropped.has(word)).map(word => rules.spells?.(word) ?? word)
    // A kind alone is no street.
    return name.length && !(name.length === 1 && kindsOf(profile).has(read.find(word => !rules.dropped.has(word))!)) ? [...new Set(name)].toSorted().join(' ') : ''
  }
  if (rules.silent?.has(read[0]!))
    read = read.slice(1)
  const [first, ...rest] = read
  if (first === undefined)
    return ''
  const opens = kindsOf(profile).has(first)
  const name = (opens ? rest : read).filter(word => !rules.dropped.has(word)).map(word => rules.spells?.(word) ?? word)
  // `Calle A` and `Calle D` keep the only letter they have, and a kind alone is no street.
  if (!name.length)
    return rest.length ? read.join(' ') : opens ? '' : canonical
  return [...opens ? [first] : [], ...rules.anyOrder ? name.toSorted() : name].join(' ')
}
