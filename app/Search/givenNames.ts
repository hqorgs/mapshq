/**
 * Streets named after people, where the register and the query have more or
 * less of the first name (#346): `J. Dailidės g.` for Jono Dailidės, `Trg bana
 * Josipa Jelačića` asked for as `trg b. jelačića`, and Sienkiewicza, which
 * people write as Henryka Sienkiewicza.
 */

import type { CountryProfile } from './CountryProfile'
import type { Language } from './profiles/languages'
import type { StreetDocument } from './StreetIndex'
import { foldText } from './normalize'
import { FIRST_NAMES } from './possessiveStreets'
import { profileFor } from './profiles'
import { linkWordsOf, NORTH_AMERICAN_DIRECTIONALS } from './profiles/languages'
import { shortFormsOf } from './shortWords'

/**
 * First names many streets have, as they stand in a street's name, folded.
 * Only these may be missing from a register's name: any other word tells one
 * street from another, as in Kleine Reichenstraße.
 */
const GIVEN_NAMES: Readonly<Partial<Record<Language, readonly string[]>>> = {
  cs: ['aloise', 'antonina', 'bedricha', 'bohumila', 'bohuslava', 'bozeny', 'eduarda', 'elisky', 'emila', 'frantiska', 'jana', 'jaroslava', 'jiriho', 'josefa', 'karla', 'karoliny', 'ladislava', 'leose', 'milady', 'petra', 'tomase', 'vaclava', 'viktora', 'vitezslava', 'vladimira', 'vojtecha', 'zdenka'],
  de: ['albert', 'alfred', 'anton', 'august', 'carl', 'christian', 'ernst', 'ferdinand', 'franz', 'friedrich', 'georg', 'gottfried', 'gustav', 'heinrich', 'hermann', 'hugo', 'jakob', 'johann', 'johannes', 'josef', 'joseph', 'karl', 'konrad', 'kurt', 'ludwig', 'martin', 'max', 'otto', 'paul', 'peter', 'richard', 'robert', 'rudolf', 'theodor', 'thomas', 'walter', 'werner', 'wilhelm'],
  es: ['alejandro', 'alfonso', 'andres', 'antonio', 'benito', 'carlos', 'diego', 'emiliano', 'federico', 'felipe', 'fernando', 'francisco', 'gabriel', 'guillermo', 'hernan', 'ignacio', 'jose', 'juan', 'lazaro', 'lope', 'luis', 'manuel', 'mariano', 'miguel', 'pablo', 'pedro', 'rafael', 'ramon', 'simon', 'tomas', 'venustiano', 'vicente'],
  fr: ['albert', 'alexandre', 'alphonse', 'anatole', 'andre', 'antoine', 'aristide', 'auguste', 'charles', 'emile', 'ernest', 'eugene', 'ferdinand', 'francois', 'gabriel', 'georges', 'gustave', 'henri', 'honore', 'jacques', 'jean', 'jules', 'leon', 'louis', 'marcel', 'maurice', 'paul', 'pierre', 'raymond', 'rene', 'robert', 'roger', 'victor'],
  hr: ['ante', 'antuna', 'franje', 'gustava', 'ivana', 'josipa', 'jurja', 'ljudevita', 'marka', 'matije', 'nikole', 'petra', 'stjepana', 'tina', 'vladimira'],
  it: ['alessandro', 'antonio', 'camillo', 'carlo', 'cesare', 'cristoforo', 'enrico', 'francesco', 'gabriele', 'giacomo', 'giosue', 'giovanni', 'giulio', 'giuseppe', 'guglielmo', 'leonardo', 'luigi', 'michelangelo', 'nazario', 'piero', 'pietro', 'umberto', 'vincenzo'],
  lt: ['antano', 'jono', 'juozo', 'jurgio', 'kazio', 'kazimiero', 'kristijono', 'petro', 'simono', 'stasio', 'vinco'],
  lv: ['andreja', 'jana', 'karla', 'krisjana', 'petera'],
  pl: ['adama', 'aleksandra', 'andrzeja', 'antoniego', 'bartosza', 'boleslawa', 'elizy', 'emilii', 'franciszka', 'fryderyka', 'gabriela', 'henryka', 'hugona', 'ignacego', 'jakuba', 'jana', 'jerzego', 'jozefa', 'juliana', 'juliusza', 'karola', 'kazimierza', 'leona', 'ludwika', 'marii', 'michala', 'mikolaja', 'piotra', 'romana', 'stanislawa', 'stefana', 'stefanii', 'tadeusza', 'wincentego', 'witolda', 'wladyslawa', 'wojciecha', 'zygmunta'],
  sk: ['andreja', 'antona', 'bozeny', 'emila', 'eugena', 'frantiska', 'gejzu', 'imricha', 'ivana', 'jakuba', 'jana', 'janka', 'jozefa', 'juraja', 'karola', 'ladislava', 'ludovita', 'martina', 'mateja', 'michala', 'milana', 'mikulasa', 'miroslava', 'pavla', 'petra', 'samuela', 'stefana', 'viktora', 'vladimira'],
  sr: ['cara', 'djordja', 'ive', 'jovana', 'mihajla', 'milosa', 'nikole', 'petra', 'stefana', 'vuka'],
}

/** The three registers' own first names (#402). */
const SOUTH_SLAVIC: readonly string[] = [...new Set([...FIRST_NAMES].map(foldText))]
const NAMES_OF = new Map<Language, ReadonlySet<string>>()

/** The first names of a language. */
function namesOf(language: Language): ReadonlySet<string> {
  let names = NAMES_OF.get(language)
  if (!names)
    NAMES_OF.set(language, names = new Set([...GIVEN_NAMES[language] ?? [], ...['hr', 'sl', 'sr'].includes(language) ? SOUTH_SLAVIC : []]))
  return names
}

/**
 * What stands before a person's name in a street's, folded and in full, and may be missing from the
 * register's: `Avenida Alcalde Gómez Laguna`, `generała Władysława Andersa`. Their short forms are
 * the ones in `shortWords.ts`.
 */
const TITLES: Readonly<Partial<Record<Language, readonly string[]>>> = {
  bg: ['doktor', 'general', 'kapitan', 'major', 'polkovnik', 'profesor'],
  cs: ['biskupa', 'doktora', 'generala', 'inzenyra', 'kapitana', 'kardinala', 'krale', 'majora', 'marsala', 'plukovnika', 'podplukovnika', 'porucika', 'prezidenta', 'profesora'],
  de: ['bischof', 'burgermeister', 'direktor', 'doktor', 'general', 'kaplan', 'kardinal', 'oberburgermeister', 'pastor', 'pfarrer', 'prasident', 'professor'],
  es: ['alcalde', 'alcaldesa', 'almirante', 'arquitecto', 'capitan', 'cardenal', 'comandante', 'doctor', 'doctora', 'don', 'dona', 'general', 'ingeniero', 'licenciado', 'maestro', 'mariscal', 'obispo', 'padre', 'pintor', 'poeta', 'presidente', 'profesor', 'profesora', 'teniente'],
  fr: ['abbe', 'amiral', 'capitaine', 'cardinal', 'chanoine', 'colonel', 'commandant', 'docteur', 'general', 'lieutenant', 'marechal', 'monseigneur', 'president', 'professeur', 'sergent'],
  hr: ['bana', 'biskupa', 'doktora', 'generala', 'kardinala', 'kneza', 'kralja', 'nadbiskupa', 'profesora'],
  it: ['ammiraglio', 'avvocato', 'capitano', 'cardinale', 'colonnello', 'don', 'dottor', 'generale', 'ingegner', 'maresciallo', 'monsignor', 'onorevole', 'papa', 'presidente', 'professor', 'senatore', 'tenente'],
  lt: ['daktaro', 'generolo', 'kapitono', 'kardinolo', 'kunigo', 'profesoriaus', 'pulkininko', 'vyskupo'],
  nl: ['burgemeester', 'doctor', 'dokter', 'dominee', 'generaal', 'kapelaan', 'monseigneur', 'pastoor', 'professor', 'wethouder'],
  pl: ['biskupa', 'doktora', 'generala', 'hetmana', 'inzyniera', 'kapitana', 'kardynala', 'krola', 'ksiecia', 'ksiedza', 'majora', 'marszalka', 'porucznika', 'prezydenta', 'profesora', 'prymasa', 'pulkownika', 'rotmistrza'],
  pt: ['almirante', 'bispo', 'capitao', 'cardeal', 'comandante', 'conselheiro', 'coronel', 'dom', 'dona', 'doutor', 'doutora', 'engenheiro', 'general', 'major', 'marechal', 'padre', 'poeta', 'presidente', 'professor', 'professora'],
  ro: ['capitan', 'colonel', 'doctor', 'general', 'inginer', 'locotenent', 'maior', 'maresal', 'preot', 'profesor'],
  sk: ['biskupa', 'doktora', 'generala', 'inziniera', 'kapitana', 'kardinala', 'krala', 'majora', 'marsala', 'plukovnika', 'porucika', 'prezidenta', 'profesora'],
  sl: ['doktorja', 'generala', 'kapetana', 'profesorja', 'skofa'],
  sr: ['doktora', 'generala', 'kapetana', 'kneza', 'kralja', 'majora', 'profesora', 'vojvode'],
}

const TITLES_OF = new Map<Language, ReadonlySet<string>>()

/** The titles of a language, in full and shortened. A letter alone is an initial. */
function titlesOf(language: Language): ReadonlySet<string> {
  let titles = TITLES_OF.get(language)
  if (!titles) {
    const full = TITLES[language] ?? []
    TITLES_OF.set(language, titles = new Set([...full, ...full.flatMap(title => shortFormsOf(title, language)).filter(short => short.length > 1)]))
  }
  return titles
}

/** Whether `word` stands before a person's name in one of the languages: `generala`, `ks`. */
export function isTitle(word: string, languages: readonly Language[]): boolean {
  return languages.some(language => titlesOf(language).has(word))
}

/** Whether `word` is a first name or a title, which a register may leave out before the name that tells the street. */
export function isBeforeFamilyName(word: string, languages: readonly Language[]): boolean {
  return isGivenName(word, languages) || isTitle(word, languages)
}

/** Whether `word` is a first name many streets have, in one of the languages. */
export function isGivenName(word: string, languages: readonly Language[]): boolean {
  return languages.some(language => namesOf(language).has(word))
}

/** `n main st` is North Main Street, and nobody's initial. */
const DIRECTIONS: ReadonlySet<string> = new Set(Object.values(NORTH_AMERICAN_DIRECTIONALS))

/** Letters of the word after a first name, at least: a family name, and no type or number. */
const MIN_FAMILY_NAME = 3

export interface OtherName {
  /** The query's text with the first name in its other form, or without it. */
  text: string
  /** The words after the first names, which the street has to have. */
  family: readonly string[]
  /** Letters typed for a first name: the street has a word that starts with each. */
  initials: readonly string[]
  /** First names and titles left out of `text`. */
  without: number
  /** Whether the street may have this word though nobody typed it: a first name, where only a title was typed. */
  mayHave?: (word: string) => boolean
}

const isName = (word: string | undefined): word is string => !!word && /^\p{L}+$/u.test(word)

/** The words for a street's type, in every form. */
const typeWords = ({ streetTypes }: CountryProfile): ReadonlySet<string> => new Set([...streetTypes].flat())

/** Where in `words` first names may stand by their place: after the type that opens the street's name, or before the one that ends it. */
function firstNamePlaces(words: readonly string[], profile: CountryProfile): number[] {
  const types = typeWords(profile)
  if (types.has(words[0]!))
    return [1]
  const at = words.findIndex((word, i) => i > 1 && types.has(word))
  // `1051 budapest andrassy ut` begins with the town, and Hungarian with the family name. English streets
  // are mostly not named after people: `s hill rd` is not Spring Hill Road (#262).
  if (profile.languages.some(language => language === 'hu' || language === 'en') || !words.slice(0, Math.max(0, at)).every(isName))
    return []
  return Array.from({ length: Math.max(0, at - 1) }, (_, i) => i)
}

/**
 * How else the register may have the first names in `text`: as initials, in
 * full where only the letter was typed, or not at all. Nor may it have the
 * title typed: `generała Władysława Andersa` is Władysława Andersa in Koszalin.
 */
export function otherNames(text: string, country: string): OtherName[] {
  const profile = profileFor(country)
  if (!profile)
    return []
  const words = text.split(' ')
  const { languages } = profile
  const links = linkWordsOf(languages)
  const types = typeWords(profile)
  const isDirection = (word: string): boolean => languages.includes('en') && DIRECTIONS.has(word)
  // The last word is the town's, or still being typed.
  const family = (i: number): string | undefined => {
    const next = words.slice(i + 1, -1).find(word => word.length > 1)
    return isName(next) && next.length >= MIN_FAMILY_NAME && !types.has(next) && !links.has(next) ? next : undefined
  }
  const letters = words.flatMap((word, i) => /^[a-z]$/.test(word) && !types.has(word) && !links.has(word) && !isDirection(word) && family(i) ? [i] : [])
  const known = words.flatMap((word, i) => isGivenName(word, languages) && family(i) ? [i] : [])
  const full = [...new Set([...known, ...firstNamePlaces(words, profile)])]
    .filter(i => isName(words[i]) && words[i]!.length >= MIN_FAMILY_NAME && !types.has(words[i]!) && !links.has(words[i]!) && family(i))
  const found: OtherName[] = []
  const add = (places: readonly number[], spelled: (word: string) => string[], rest: Omit<OtherName, 'text' | 'family'>): void => {
    const last = Math.max(...places)
    found.push({ text: words.flatMap((word, i) => places.includes(i) ? spelled(word) : [word]).join(' '), family: [family(last)!], ...rest })
  }
  if (letters.length)
    add(letters, () => [], { initials: letters.map(i => words[i]!), without: 0 })
  if (full.length)
    add(full, word => [word[0]!], { initials: [], without: 0 })
  if (known.length)
    add(known, () => [], { initials: [], without: known.length })
  const titles = words.flatMap((word, i) => isTitle(word, languages) && !known.includes(i) && !types.has(word) && family(i) ? [i] : [])
  if (titles.length) {
    // `Calle del Doctor Fleming` is Calle Fleming: the small words go with the title.
    const before = titles.flatMap((title) => {
      const first = words.slice(0, title).findLastIndex(word => !links.has(word)) + 1
      return Array.from({ length: title - first }, (_, i) => first + i)
    })
    add([...before, ...known, ...titles], () => [], { initials: [], without: known.length + titles.length, ...(known.length ? {} : { mayHave: (word: string) => isGivenName(word, languages) }) })
  }
  return found
}

/**
 * How well a street is the one typed with its first name in another form, 0
 * when it is not: it has the family name, and a word for each letter typed or
 * no first name at all, which is half as good (Corso Garibaldi for `corso g.
 * garibaldi`). Where first names are left out, none that was not typed: only
 * `generała andersa` may be Władysława Andersa.
 */
export function otherNameFits({ kind, name, name_alt }: Pick<StreetDocument, 'kind' | 'name' | 'name_alt'>, text: string, { family, initials, without, mayHave }: OtherName): 0 | 0.5 | 1 {
  if (kind !== 'street')
    return 0
  const typed = new Set(text.split(' '))
  const fits = [name, ...(name_alt ?? [])].map((form) => {
    const words = form.split(' ')
    if (!family.every(word => words.includes(word)))
      return 0
    const more = words.filter(word => !typed.has(word) && !mayHave?.(word))
    if (!more.length)
      return without || initials.length ? 0.5 : 1
    return !without && initials.every(letter => more.some(word => word.startsWith(letter))) ? 1 : 0
  })
  return fits.includes(1) ? 1 : fits.includes(0.5) ? 0.5 : 0
}

/**
 * The words of a query as a street's name has its first names: `corso
 * giuseppe garibaldi` for `corso g garibaldi`, and without the letter for a
 * name with more before the family name (Trg bana Josipa Jelačića), `j
 * dailides g` for `jono dailides g`. Empty when the name has none in another form.
 */
export function firstNamesAsNamed(words: readonly string[], name: string, country: string): string[][] {
  const profile = profileFor(country)
  if (!profile)
    return []
  const parts = name.split(' ')
  const links = linkWordsOf(profile.languages)
  // The family name comes next, after other first names at the most.
  const family = words.findIndex((word, i) => i > 0 && isName(word) && word.length >= MIN_FAMILY_NAME && !profile.streetTypes.has(word) && !links.has(word) && parts.indexOf(word) > 0)
  const isFirstName = (i: number, fits: (word: string) => boolean): boolean => i < family && words.slice(i, family).every(fits)
  const missing = parts.slice(0, parts.indexOf(words[family]!)).filter(part => !words.includes(part) && !profile.streetTypes.has(part))
  const inFull = (letter: string): string | undefined => /^[a-z]$/.test(letter) ? missing.find(part => part.length > 1 && part.startsWith(letter)) : undefined
  if (words.some((_, i) => isFirstName(i, word => !!inFull(word))))
    return [words.map((word, i) => isFirstName(i, word => !!inFull(word)) ? inFull(word)! : word), words.filter((_, i) => !isFirstName(i, word => !!inFull(word)))]
  const isInitial = (word: string): boolean => isName(word) && word.length >= MIN_FAMILY_NAME && !links.has(word) && missing.includes(word[0]!)
  return words.some((_, i) => isFirstName(i, isInitial)) ? [words.map((word, i) => isFirstName(i, isInitial) ? word[0]! : word)] : []
}
