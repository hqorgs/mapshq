/**
 * Address vocabulary per language (#32): street types and their
 * abbreviations, words people shorten, unit designators, house-number
 * markers and suffixes. Country profiles combine the languages spoken
 * there; nothing here is country specific.
 *
 * Every string is already in folded form (the output of `foldText`), and a
 * form may span two words (`p zza`, because the fold turns `P.zza` into
 * two words).
 */

export type Language =
  | 'bg' | 'ca' | 'cs' | 'da' | 'de' | 'el' | 'en' | 'es' | 'et' | 'eu' | 'fi' | 'fo' | 'fr' | 'ga'
  | 'gl' | 'hr' | 'hu' | 'is' | 'it' | 'lb' | 'lt' | 'lv' | 'mt' | 'nl' | 'no' | 'pl' | 'pt' | 'ro'
  | 'sk' | 'sl' | 'sr' | 'sv' | 'tl' | 'tr'

/**
 * One street type. `canonical` is what every form becomes on both the
 * index and the query side; it is the same across languages for the same
 * concept, so a street indexed under one profile is still found when the
 * query is read under a neighbouring one. The first form listed for a
 * language is its written-out word, used for the expanded `name_alt`.
 *
 * The canonical form is the short one people type (`st`, `str`, `ave`)
 * because Typesense matches only the last query word as a prefix: a query
 * `downing st` must meet the indexed text as a complete word.
 */
export interface StreetType {
  canonical: string
  forms: Partial<Record<Language, readonly string[]>>
}

export const STREET_TYPES: readonly StreetType[] = [
  // English
  { canonical: 'st', forms: { en: ['street', 'st'], ga: ['sraid'] } },
  { canonical: 'rd', forms: { en: ['road', 'rd'], ga: ['bothar'] } },
  { canonical: 'dr', forms: { en: ['drive', 'dr'] } },
  { canonical: 'ln', forms: { en: ['lane', 'ln'], ga: ['lana'] } },
  { canonical: 'ct', forms: { en: ['court', 'ct', 'crt'] } },
  { canonical: 'cir', forms: { en: ['circle', 'cir'] } },
  { canonical: 'ter', forms: { en: ['terrace', 'ter', 'terr'] } },
  { canonical: 'pkwy', forms: { en: ['parkway', 'pkwy', 'pky'] } },
  { canonical: 'hwy', forms: { en: ['highway', 'hwy'] } },
  { canonical: 'cres', forms: { en: ['crescent', 'cres', 'cresc'] } },
  { canonical: 'cl', forms: { en: ['close', 'cl'] } },
  { canonical: 'gdns', forms: { en: ['gardens', 'gdns'] } },
  { canonical: 'gr', forms: { en: ['grove', 'gr', 'gro'] } },
  { canonical: 'trl', forms: { en: ['trail', 'trl'] } },
  { canonical: 'expy', forms: { en: ['expressway', 'expy'] } },
  { canonical: 'fwy', forms: { en: ['freeway', 'fwy'] } },
  { canonical: 'aly', forms: { en: ['alley', 'aly'] } },
  { canonical: 'pde', forms: { en: ['parade', 'pde'] } },
  { canonical: 'sq', forms: { en: ['square', 'sq'], fr: ['square', 'sq'] } },

  // Shared across languages
  {
    canonical: 'str',
    forms: { de: ['strasse', 'str'], nl: ['straat', 'str'], ro: ['strada', 'str'], it: ['strada', 'str'], lb: ['strooss'], is: ['straeti'] },
  },
  {
    canonical: 'ave',
    forms: {
      en: ['avenue', 'ave', 'av'],
      fr: ['avenue', 'av', 'ave'],
      es: ['avenida', 'avda', 'av', 'ave', 'avd'],
      ca: ['avinguda', 'av', 'avda', 'avd', 'avgda'],
      gl: ['avenida', 'av', 'avda', 'avd'],
      pt: ['avenida', 'av'],
      hr: ['avenija'],
      sr: ['avenija'],
      el: ['leoforos', 'leof', 'lef'],
      ga: ['ascaill'],
    },
  },
  {
    canonical: 'blvd',
    forms: {
      en: ['boulevard', 'blvd', 'bvd'],
      fr: ['boulevard', 'bd', 'boul', 'bld', 'blvd'],
      es: ['bulevar', 'boulevard', 'blvd'],
      de: ['boulevard'],
      nl: ['boulevard'],
      ro: ['bulevardul', 'bulevard', 'bd', 'bdul', 'blvd'],
      sr: ['bulevar', 'bul'],
      hr: ['bulevar'],
      lv: ['bulvaris', 'bulv'],
      bg: ['bulevard', 'bul'],
      tr: ['bulvari', 'blv'],
    },
  },
  {
    canonical: 'pl',
    forms: {
      // `plz` is how the US Postal Service and the Census write Plaza.
      en: ['place', 'pl', 'plaza', 'plz'],
      fr: ['place', 'pl'],
      de: ['platz', 'pl'],
      pl: ['plac', 'pl'],
      es: ['plaza', 'pl', 'pza', 'plz'],
      ca: ['placa', 'pl'],
      gl: ['praza'],
      pt: ['praca', 'pc', 'pca'],
      it: ['piazza', 'p zza', 'pza', 'p za', 'pzza'],
      ro: ['piata', 'p ta', 'pta'],
      el: ['plateia', 'pl'],
      da: ['plads', 'pladsen', 'pl'],
      no: ['plass', 'plassen', 'pl'],
      nl: ['plein', 'pln'],
      hu: ['ter'],
      lt: ['aikste'],
      lv: ['laukums', 'lauk'],
      lb: ['plaz'],
      ga: ['plas'],
      // `площад` folds to `ploscad`; the official Latin spelling is `ploshtad`.
      bg: ['ploscad', 'ploshtad', 'pl'],
      mt: ['pjazza'],
      tr: ['meydani', 'meydan'],
    },
  },
  { canonical: 'rte', forms: { en: ['route', 'rte'], fr: ['route', 'rte', 'rt'] } },
  {
    canonical: 'allee',
    forms: {
      fr: ['allee', 'all'],
      de: ['allee'],
      nl: ['allee'],
      da: ['alle'],
      no: ['alle', 'allee'],
      sv: ['allen', 'alle'],
      pl: ['aleja', 'aleje', 'al'],
      lt: ['aleja', 'al'],
      ro: ['aleea', 'al'],
      pt: ['alameda', 'al'],
    },
  },
  { canonical: 'gata', forms: { da: ['gade', 'gaden'], no: ['gate', 'gata', 'gaten', 'gt'], sv: ['gatan', 'gata'], is: ['gata'], fo: ['gota'], fi: ['katu'] } },
  { canonical: 'vej', forms: { da: ['vej', 'vejen'], no: ['veien', 'vei', 'vegen', 'veg'], sv: ['vagen', 'vag'], is: ['vegur'], fo: ['vegur'], fi: ['tie'] } },
  { canonical: 'torg', forms: { sv: ['torget', 'torg'], no: ['torget', 'torg'], fi: ['tori'] } },
  { canonical: 'ul', forms: { pl: ['ulica', 'ul'], sk: ['ulica', 'ul'], hr: ['ulica', 'ul'], sr: ['ulica', 'ul'], sl: ['ulica', 'ul'], bg: ['ulica', 'ulitsa', 'ul'] } },
  { canonical: 'trg', forms: { hr: ['trg'], sr: ['trg'], sl: ['trg'] } },
  { canonical: 'pr', forms: { lv: ['prospekts', 'pr'], lt: ['prospektas', 'pr'] } },
  { canonical: 'trva', forms: { es: ['travesia', 'trva', 'trav'], pt: ['travessa', 'tv', 'trav'] } },
  { canonical: 'calz', forms: { es: ['calzada', 'calz', 'czda'], pt: ['calcada', 'calc'] } },
  { canonical: 'largo', forms: { it: ['largo', 'l go', 'lgo'], pt: ['largo', 'lg', 'lgo', 'lrg'] } },
  { canonical: 'po', forms: { es: ['paseo', 'po', 'pso'], ca: ['passeig', 'pg'] } },
  { canonical: 'ctra', forms: { es: ['carretera', 'ctra', 'crta'], ca: ['carretera', 'ctra'] } },

  // French
  { canonical: 'rue', forms: { fr: ['rue'] } },
  { canonical: 'ch', forms: { fr: ['chemin', 'ch', 'chem'] } },
  { canonical: 'imp', forms: { fr: ['impasse', 'imp'] } },
  { canonical: 'quai', forms: { fr: ['quai', 'qu'] } },
  { canonical: 'crs', forms: { fr: ['cours', 'crs'] } },
  { canonical: 'fbg', forms: { fr: ['faubourg', 'fbg', 'fg'] } },
  { canonical: 'pass', forms: { fr: ['passage', 'pass', 'pas'] } },
  { canonical: 'chee', forms: { fr: ['chaussee', 'chee', 'chau'], de: ['chaussee'] } },

  // German and Dutch
  { canonical: 'weg', forms: { de: ['weg'], nl: ['weg'] } },
  { canonical: 'gasse', forms: { de: ['gasse'] } },
  { canonical: 'laan', forms: { nl: ['laan'] } },
  { canonical: 'stwg', forms: { nl: ['steenweg', 'stwg'] } },

  // Italian
  { canonical: 'via', forms: { it: ['via'] } },
  { canonical: 'viale', forms: { it: ['viale', 'v le', 'vle'] } },
  { canonical: 'corso', forms: { it: ['corso', 'c so', 'cso'] } },
  { canonical: 'piazzale', forms: { it: ['piazzale', 'p le', 'ple'] } },
  { canonical: 'piazzetta', forms: { it: ['piazzetta', 'p tta', 'ptta'] } },
  { canonical: 'contrada', forms: { it: ['contrada', 'c da'] } },
  { canonical: 'vicolo', forms: { it: ['vicolo', 'vic', 'v lo'] } },

  // Iberian
  { canonical: 'calle', forms: { es: ['calle', 'cl', 'cll'], ca: ['carrer'], eu: ['kalea'] } },
  { canonical: 'rua', forms: { pt: ['rua', 'r'], gl: ['rua', 'r'] } },
  { canonical: 'estr', forms: { pt: ['estrada', 'estr'] } },
  { canonical: 'cno', forms: { es: ['camino', 'cno', 'cmno'] } },
  { canonical: 'rda', forms: { es: ['ronda', 'rda'] } },
  { canonical: 'gta', forms: { es: ['glorieta', 'gta'] } },
  { canonical: 'cjon', forms: { es: ['callejon', 'cjon', 'cjn'] } },
  { canonical: 'priv', forms: { es: ['privada', 'priv'] } },

  // Central and Eastern Europe
  { canonical: 'os', forms: { pl: ['osiedle', 'os'] } },
  { canonical: 'nam', forms: { cs: ['namesti', 'nam'], sk: ['namestie', 'nam'] } },
  { canonical: 'tr', forms: { cs: ['trida', 'tr'], sk: ['trieda', 'tr'] } },
  { canonical: 'nabr', forms: { cs: ['nabrezi', 'nabr'], sk: ['nabrezie', 'nabr'] } },
  { canonical: 'u', forms: { hu: ['utca', 'u'] } },
  { canonical: 'ut', forms: { hu: ['ut'] } },
  { canonical: 'krt', forms: { hu: ['korut', 'krt'] } },
  { canonical: 'rkp', forms: { hu: ['rakpart', 'rkp'] } },
  { canonical: 'cal', forms: { ro: ['calea', 'cal'] } },
  { canonical: 'sos', forms: { ro: ['soseaua', 'sos'] } },
  { canonical: 'spl', forms: { ro: ['splaiul', 'spl'] } },
  { canonical: 'intr', forms: { ro: ['intrarea', 'intr'] } },
  { canonical: 'odos', forms: { el: ['odos', 'od'] } },
  { canonical: 'cesta', forms: { sl: ['cesta', 'c'], hr: ['cesta'] } },
  { canonical: 'sose', forms: { bg: ['sose', 'shose'] } },

  // Maltese and Turkish
  { canonical: 'triq', forms: { mt: ['triq'] } },
  { canonical: 'vjal', forms: { mt: ['vjal'] } },
  { canonical: 'sqaq', forms: { mt: ['sqaq'] } },
  { canonical: 'cad', forms: { tr: ['caddesi', 'cad', 'cd'] } },
  { canonical: 'sok', forms: { tr: ['sokak', 'sokagi', 'sok', 'sk'] } },

  // Baltic
  { canonical: 'tn', forms: { et: ['tanav', 'tn'] } },
  { canonical: 'mnt', forms: { et: ['maantee', 'mnt'] } },
  { canonical: 'pst', forms: { et: ['puiestee', 'pst'] } },
  { canonical: 'tee', forms: { et: ['tee'] } },
  { canonical: 'iela', forms: { lv: ['iela'] } },
  { canonical: 'g', forms: { lt: ['gatve', 'g'] } },

  // Filipino / Tagalog
  { canonical: 'kalye', forms: { tl: ['kalye', 'kly', 'kalsada'] } },
  { canonical: 'daan', forms: { tl: ['daan', 'daang'] } },
  { canonical: 'eskinita', forms: { tl: ['eskinita'] } },
]

/**
 * Street-type forms that are written glued to the end of the name
 * (`Hauptstraße`, `Vesterbrogade`, `Mannerheimintie`). The canonical form
 * splits them off so `hauptstr`, `hauptstrasse` and `haupt str` all meet.
 * Each must be a street-type form of the same language.
 */
export const COMPOUND_SUFFIXES: Partial<Record<Language, readonly string[]>> = {
  // A glued short form is as common as the full one (`Hauptpl.`, `Stationspln`,
  // `Stationspl.`, `Brusselsestwg`, `Rådhuspl.`, `Storgt.`).
  de: ['strasse', 'str', 'weg', 'gasse', 'platz', 'pl', 'allee'],
  nl: ['steenweg', 'stwg', 'straat', 'str', 'laan', 'weg', 'plein', 'pln', 'pl'],
  da: ['gaden', 'gade', 'vejen', 'vej', 'alle', 'pladsen', 'plads', 'pl'],
  no: ['gaten', 'gata', 'gate', 'gt', 'veien', 'vegen', 'vei', 'veg', 'plass', 'plassen', 'pl', 'alle', 'torget', 'torg'],
  sv: ['gatan', 'gata', 'vagen', 'vag', 'torget', 'torg', 'allen'],
  fi: ['katu', 'tie', 'tori'],
  is: ['gata', 'vegur', 'straeti'],
  fo: ['gota', 'vegur'],
  lb: ['strooss'],
}

/**
 * Short forms of two words that are one only where they open a name: `C.da San
 * Nicola` is a contrada, `Via C. da Sesto` a street after Cesare da Sesto (#329).
 */
export const OPENING_PAIRS: ReadonlySet<string> = new Set(['c da'])

/** A compound split leaves at least this many letters of the name. */
export const MIN_COMPOUND_STEM = 3

/**
 * Endings of a glued name that people shorten and registers write out
 * (`Prinsengr.` is Prinsengracht, #329). The name stays one word.
 */
export const GLUED_SHORT_FORMS: Partial<Record<Language, Readonly<Record<string, string>>>> = {
  nl: { gr: 'gracht' },
}

/**
 * Words shortened in street names that are not street types: to the short form
 * where registers write either, to the full word where only people shorten it (#329).
 */
export const WORD_FORMS: Partial<Record<Language, Readonly<Record<string, string>>>> = {
  en: { saint: 'st', mount: 'mt', fort: 'ft', doctor: 'dr' },
  fr: { saint: 'st', sainte: 'ste' },
  de: { sankt: 'st' },
  nl: { sint: 'st' },
  es: { rbla: 'rambla', cta: 'cuesta', cda: 'cerrada', prol: 'prolongacion', cto: 'circuito', urb: 'urbanizacion', pje: 'pasaje', psje: 'pasaje' },
  it: { loc: 'localita', fraz: 'frazione' },
  // `Bº` folds to `bo`.
  pt: { pct: 'praceta', pcta: 'praceta', prct: 'praceta', urb: 'urbanizacao', bc: 'beco', bo: 'bairro' },
}

/** Quebec's compass words, which end a street's name: `rue Sherbrooke O`. */
export const FRENCH_DIRECTIONALS: Readonly<Record<string, string>> = { nord: 'n', sud: 's', est: 'e', ouest: 'o' }

/** Compass words that the United States and Canada abbreviate in street names. */
export const NORTH_AMERICAN_DIRECTIONALS: Readonly<Record<string, string>> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
}

/** Words that introduce a unit (apartment, suite, floor, door), followed by its value. */
export const UNIT_DESIGNATORS: Partial<Record<Language, readonly string[]>> = {
  en: ['apt', 'apartment', 'suite', 'ste', 'unit', 'flat', 'fl', 'floor', 'rm', 'room', 'bldg', 'building', '#'],
  fr: ['apt', 'appt', 'appartement', 'app', 'bte', 'boite', 'etage', 'bat', 'batiment', 'esc', 'escalier', 'porte'],
  de: ['wohnung', 'whg', 'top', 'stiege', 'tur'],
  nl: ['bus', 'bs'],
  it: ['int', 'interno', 'scala', 'sc', 'piano'],
  es: ['piso', 'puerta', 'pta', 'esc', 'escalera', 'planta', 'depto', 'dpto', 'departamento', 'int', 'interior', 'local', 'loc'],
  ca: ['pis', 'porta', 'esc'],
  gl: ['piso', 'porta'],
  pt: ['andar', 'esq', 'dto', 'frente', 'fte', 'sala', 'apto'],
  pl: ['m', 'lok', 'lokal', 'mieszkanie', 'gab', 'gabinet', 'pok', 'pokoj'],
  cs: ['byt'],
  sk: ['byt'],
  hu: ['em', 'emelet', 'ajto'],
  ro: ['ap', 'apartament', 'bl', 'bloc', 'sc', 'scara', 'et', 'etaj'],
  el: ['diam', 'diamerisma'],
  hr: ['stan', 'kat', 'lok', 'lokal'],
  sr: ['stan', 'sprat', 'lok', 'lokal'],
  sl: ['stanovanje', 'lokal'],
  da: ['th', 'tv', 'mf', 'sal', 'lejl'],
  no: ['leil', 'leilighet'],
  sv: ['lgh', 'lagenhet'],
  fi: ['as', 'asunto'],
  is: ['ibud'],
  et: ['korter', 'kab', 'kabinet'],
  lv: ['dz', 'dzivoklis', 'kab', 'kabinets'],
  lt: ['but', 'butas', 'kab', 'kabinetas'],
  bg: ['ap', 'apartament', 'et', 'etaz', 'vhod', 'vh', 'bl', 'blok'],
  tl: ['unit', 'flr', 'floor', 'bldg', 'building', 'rm', 'room', 'ste', 'suite', 'phase', 'purok', 'prk', 'sitio', 'tower', 'twr', 'door', 'stall', '#'],
  tr: ['daire', 'kat'],
}

/** The languages whose street names follow the type: `Via Scala`, where `100 St Suite 5` has the type last. */
const NAMES_BEHIND_TYPE: readonly Language[] = ['fr', 'it', 'es', 'ca', 'gl', 'pt', 'ro']

/** Whether a unit word is one of a language that has a street's name behind its type. */
export function isNamedBehindType(unit: string, languages: readonly Language[]): boolean {
  return languages.some(language => NAMES_BEHIND_TYPE.includes(language) && UNIT_DESIGNATORS[language]?.includes(unit))
}

/** Words written before a house number (`Str. Lipscani nr. 5`, `Calle Mayor nº 3`). */
export const NUMBER_MARKERS: Partial<Record<Language, readonly string[]>> = {
  en: ['no'],
  // Not `n`, which is a national road (`N 10`).
  fr: ['no', 'nr', 'numero'],
  de: ['nr', 'hausnr', 'hausnummer'],
  nl: ['nr', 'nummer', 'huisnummer'],
  es: ['no', 'nr', 'num', 'numero', 'n'],
  ca: ['nr', 'num', 'n'],
  gl: ['no', 'n'],
  // `CCI 103`: the box of a rural round, which has the house's number.
  pt: ['no', 'nr', 'n', 'num', 'numero', 'cci'],
  it: ['n', 'nr', 'numero', 'civico'],
  ro: ['nr', 'numarul', 'numar'],
  hr: ['br', 'broj'],
  sr: ['br', 'broj'],
  pl: ['nr'],
  hu: ['szam'],
  da: ['nr'],
  sv: ['nr'],
  no: ['nr'],
  cs: ['c'],
  sk: ['c'],
  sl: ['st'],
  bg: ['no', 'nomer'],
  tl: ['no', 'num'],
  tr: ['no'],
}

/** Words that extend a house number (`12 bis`, `3 ter`). */
export const NUMBER_SUFFIXES: Partial<Record<Language, readonly string[]>> = {
  fr: ['bis', 'ter', 'quater'],
  it: ['bis', 'ter'],
  es: ['bis', 'dup'],
  pt: ['bis'],
  ro: ['bis'],
}

/** The small words inside a street's name that people leave out, by language, folded (`d'` is `d`). */
const LINK_WORDS: Readonly<Partial<Record<Language, readonly string[]>>> = {
  fr: ['de', 'du', 'des', 'd', 'la', 'le', 'les', 'l'],
  it: ['di', 'del', 'dello', 'della', 'dell', 'dei', 'degli', 'delle', 'd', 'la', 'il', 'lo', 'l'],
  es: ['de', 'del', 'la', 'las', 'el', 'los', 'd'],
  ca: ['de', 'del', 'dels', 'd', 'la', 'les', 'el', 'els', 'l'],
  pt: ['de', 'do', 'da', 'dos', 'das', 'd'],
  nl: ['de', 'den', 'der', 'het', 't', 'van'],
  tl: ['ng', 'sa'],
}

/** The words after which a town's official name says where it lies (`Krems an der Donau`, `Villefranche-sur-Saône`), by language, folded. */
const TOWN_SITE_WORDS: Readonly<Partial<Record<Language, readonly string[]>>> = {
  de: ['am', 'an', 'auf', 'bei', 'im', 'in', 'ob', 'unter', 'vor'],
  fr: ['de', 'du', 'd', 'en', 'la', 'les', 'sous', 'sur'],
  it: ['al', 'd', 'del', 'della', 'di', 'in', 'nell', 'sul', 'sulla'],
  es: ['de', 'del', 'la'],
  pt: ['da', 'de', 'do'],
  nl: ['aan', 'bij', 'in', 'op'],
  en: ['by', 'in', 'le', 'on', 'under', 'upon'],
  cs: ['na', 'nad', 'pod', 'u', 'v'],
  sk: ['nad', 'pod', 'pri'],
  pl: ['nad'],
  sl: ['na', 'ob', 'pri', 'v'],
  hr: ['na', 'nad'],
  tl: ['ng', 'sa'],
}

const linkWordSets = new Map<string, ReadonlySet<string>>()

/** Whether `word`, in the name of a town where any of `languages` is spoken, begins what only says where the town lies. */
export function saysWhereTownLies(word: string, languages: readonly Language[]): boolean {
  return languages.some(language => !!TOWN_SITE_WORDS[language]?.includes(word))
}

/** The articles that follow such a word (`an der Donau`, `sur le Loir`), by language, folded. */
const TOWN_SITE_ARTICLES: Readonly<Partial<Record<Language, readonly string[]>>> = {
  de: ['dem', 'den', 'der', 'die'],
  fr: ['l', 'le'],
  it: ['i', 'il', 'l', 'la'],
  es: ['el', 'las', 'los'],
  nl: ['de', 'den', 'der', 'het'],
  en: ['the'],
}

/** Whether `word` is an article after such a word. */
export function isTownArticle(word: string, languages: readonly Language[]): boolean {
  return languages.some(language => !!TOWN_SITE_ARTICLES[language]?.includes(word))
}

/**
 * A town's name, or a query, with only the words that tell it apart (#332):
 * `krems donau` for `krems an der donau`, `newcastle tyne` for `newcastle upon
 * tyne`. The first word always stays, and a name of one such word is as it was.
 */
export function tellingTownName(name: string, languages: readonly Language[]): string {
  const words = name.split(' ')
  const telling = words.filter((word, i) => i === 0 || !(saysWhereTownLies(word, languages) || isTownArticle(word, languages)))
  return telling.length > 1 ? telling.join(' ') : name
}

/** The small words (`LINK_WORDS`) of any of `languages`. */
export function linkWordsOf(languages: readonly Language[]): ReadonlySet<string> {
  const key = languages.join(',')
  let set = linkWordSets.get(key)
  if (!set) {
    set = new Set(languages.flatMap(language => LINK_WORDS[language] ?? []))
    linkWordSets.set(key, set)
  }
  return set
}
