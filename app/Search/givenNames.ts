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

/** What stands before a person's name in a street's, folded, and may be missing from the register's (`Avenida Alcalde Gómez Laguna`). */
const TITLES: Readonly<Partial<Record<Language, readonly string[]>>> = {
  de: ['burgermeister', 'doktor', 'dr', 'general', 'pfarrer', 'professor'],
  es: ['alcalde', 'alcaldesa', 'arquitecto', 'capitan', 'comandante', 'doctor', 'doctora', 'dr', 'general', 'gral', 'ingeniero', 'maestro', 'obispo', 'padre', 'pintor', 'poeta', 'presidente', 'profesor'],
  fr: ['abbe', 'capitaine', 'colonel', 'commandant', 'docteur', 'dr', 'general', 'marechal', 'president', 'professeur'],
  it: ['cardinale', 'don', 'dottor', 'generale', 'monsignor', 'papa', 'professor'],
  pt: ['doutor', 'dr', 'engenheiro', 'general', 'marechal', 'padre', 'poeta', 'presidente', 'professor'],
}

/** Whether `word` is a first name or a title, which a register may leave out before the name that tells the street. */
export function isBeforeFamilyName(word: string, languages: readonly Language[]): boolean {
  return isGivenName(word, languages) || languages.some(language => TITLES[language]?.includes(word))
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
  /** First names left out of `text`. */
  without: number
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
 * full where only the letter was typed, or not at all.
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
  const add = (places: readonly number[], spelled: (word: string) => string[], rest: Pick<OtherName, 'initials' | 'without'>): void => {
    const last = Math.max(...places)
    found.push({ text: words.flatMap((word, i) => places.includes(i) ? spelled(word) : [word]).join(' '), family: [family(last)!], ...rest })
  }
  if (letters.length)
    add(letters, () => [], { initials: letters.map(i => words[i]!), without: 0 })
  if (full.length)
    add(full, word => [word[0]!], { initials: [], without: 0 })
  if (known.length)
    add(known, () => [], { initials: [], without: known.length })
  return found
}

/**
 * How well a street is the one typed with its first name in another form, 0
 * when it is not: it has the family name, and a word for each letter typed or
 * no first name at all, which is half as good (Corso Garibaldi for `corso g.
 * garibaldi`). Where first names are left out, none that was not typed.
 */
export function otherNameFits({ kind, name, name_alt }: Pick<StreetDocument, 'kind' | 'name' | 'name_alt'>, text: string, { family, initials, without }: OtherName): 0 | 0.5 | 1 {
  if (kind !== 'street')
    return 0
  const typed = new Set(text.split(' '))
  const fits = [name, ...(name_alt ?? [])].map((form) => {
    const words = form.split(' ')
    if (!family.every(word => words.includes(word)))
      return 0
    const more = words.filter(word => !typed.has(word))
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
