/**
 * Words people shorten inside a street's name (#333): `Gl. Kongevej` for
 * Gammel Kongevej, `Gt Portland St` for Great Portland Street.
 *
 * Registers write both, Denmark has Gl. Landevej too, so a name keeps the form
 * it has and a query is asked again with the other one when nothing has all
 * its words. Words every register writes out are in `WORD_FORMS` instead.
 */

import type { CountryProfile } from './CountryProfile'
import type { Language } from './profiles/languages'
import { canonicalWords } from './CountryProfile'
import { profileFor } from './profiles'
import { otherDays } from './streetNumerals'

/** Forms of one word by language, folded, the short one first; a register may have any of them. */
const SHORT_WORDS: Readonly<Partial<Record<Language, ReadonlyArray<readonly string[]>>>> = {
  da: [['gl', 'gammel', 'gamle'], ['ndr', 'nordre'], ['sdr', 'sondre', 'sonder'], ['nr', 'norre'], ['vestr', 'vestre'], ['boul', 'boulevard'], ['ostr', 'ostre'], ['kgs', 'kongens'], ['skt', 'sankt', 'sct', 'sanct'], ['st', 'store'], ['ll', 'lille'], ['chr', 'christian'], ['dr', 'doktor']],
  no: [['gl', 'gamle'], ['st', 'sankt', 'store'], ['ndr', 'nordre'], ['sdr', 'sondre'], ['kr', 'kristian'], ['chr', 'christian'], ['dr', 'doktor'], ['johs', 'johannes'], ['gml', 'gamle']],
  sv: [['n', 'norra'], ['s', 'sodra'], ['o', 'ostra'], ['v', 'vastra'], ['st', 'stora', 'sankt'], ['s t', 'sankt', 'st'], ['l', 'lilla'], ['g', 'gamla']],
  nl: [['just', 'justus'], ['mgr', 'monseigneur'], ['nwe', 'nieuwe'], ['nz', 'nieuwezijds'], ['n z', 'nieuwezijds'], ['oz', 'oudezijds'], ['o z', 'oudezijds'], ['gr', 'grote'], ['kl', 'kleine'], ['burg', 'burgemeester'], ['gen', 'generaal'], ['kon', 'koningin', 'koning'], ['prof', 'professor'], ['ds', 'dominee'], ['dr', 'doctor', 'dokter'], ['mr', 'meester'], ['ir', 'ingenieur'], ['jhr', 'jonkheer'], ['jac', 'jacob'], ['weth', 'wethouder'], ['past', 'pastoor'], ['pr', 'prins', 'prinses'], ['gebr', 'gebroeders'], ['joh', 'johan', 'johannes'], ['jos', 'jozef'], ['kan', 'kanunnik'], ['kard', 'kardinaal'], ['burgem', 'burgemeester']],
  de: [['fr', 'friedrich'], ['gr', 'grosse', 'grosser'], ['kl', 'kleine', 'kleiner'], ['gen', 'general'], ['dr', 'doktor'], ['prof', 'professor'], ['bgm', 'burgermeister'], ['wr', 'wiener'], ['u', 'untere', 'unterer'], ['o', 'obere', 'oberer'], ['d', 'der', 'den', 'dem'], ['ing', 'ingenieur'], ['dir', 'direktor'], ['joh', 'johann'], ['ferd', 'ferdinand'], ['pfr', 'pfarrer']],
  lb: [['jos', 'joseph', 'josef'], ['zi', 'zone industrielle'], ['za', 'zone d activites']],
  et: [['t', 'tanav']],
  hu: [['ltp', 'lakotelep'], ['szt', 'szent'], ['dr', 'doktor'], ['gr', 'grof'], ['gy', 'gyorgy', 'gyula'], ['kir', 'kiraly']],
  ro: [['sf', 'sfantul', 'sfanta', 'sfintii'], ['dr', 'doctor'], ['gen', 'general'], ['prof', 'profesor'], ['ing', 'inginer'], ['col', 'colonel'], ['cpt', 'capitan'], ['mr', 'maior'], ['lt', 'locotenent'], ['gh', 'gheorghe', 'ghe'], ['slt', 'sublocotenent'], ['serg', 'sergent', 'sg'], ['maj', 'maior'], ['const', 'constantin'], ['acad', 'academician'], ['av', 'aviator']],
  el: [['ag', 'agiou', 'agias', 'agion'], ['vas', 'vasileos', 'vasilissis', 'vasileiou'], ['meg', 'megalou'], ['ethn', 'ethnikis', 'eth'], ['patr', 'patriarchou'], ['kon', 'konstantinou'], ['ath', 'athanasiou'], ['ioan', 'ioannou'], ['dim', 'dimitriou'], ['nik', 'nikolaou'], ['gr', 'grigoriou'], ['geor', 'georgiou'], ['el', 'elevtheriou', 'eleftheriou'], ['al', 'alexandrou'], ['chr', 'christou'], ['sp', 'spyrou', 'spyridonos'], ['emm', 'emmanouil'], ['str', 'stratigou', 'stratarchou']],
  en: [['gt', 'great'], ['grt', 'great'], ['upr', 'upper'], ['lwr', 'lower'], ['lr', 'lower'], ['lt', 'little'], ['lk', 'lake'], ['rnch', 'ranch'], ['nth', 'north'], ['sth', 'south'], ['ste', 'sainte'], ['twp', 'township'], ['co', 'county'], ['cr', 'county road'], ['sr', 'state route', 'state road']],
  fr: [['sent', 'sentier'], ['ctre', 'centre'], ['cr', 'cours'], ['zi', 'zone industrielle'], ['gal', 'general'], ['gen', 'general'], ['mal', 'marechal'], ['cdt', 'commandant'], ['cne', 'capitaine'], ['col', 'colonel'], ['lt', 'lieutenant'], ['dr', 'docteur'], ['prof', 'professeur'], ['pdt', 'president'], ['gd', 'grand'], ['gde', 'grande'], ['pt', 'petit'], ['pte', 'petite'], ['vx', 'vieux'], ['n d', 'notre dame'], ['nd', 'notre dame'], ['2', 'deux'], ['3', 'trois'], ['4', 'quatre'], ['5', 'cinq'], ['7', 'sept'], ['9', 'neuf'], ['12', 'douze']],
  it: [['s', 'san', 'santa', 'sant'], ['f lli', 'fratelli'], ['gen', 'generale'], ['dott', 'dottor'], ['prof', 'professor'], ['cap', 'capitano'], ['col', 'colonnello'], ['mons', 'monsignor'], ['card', 'cardinale'], ['cav', 'cavaliere'], ['ss', 'santissima', 'santissimo', 'santi'], ['dr', 'dottor'], ['ing', 'ingegnere'], ['avv', 'avvocato'], ['ten', 'tenente'], ['arch', 'architetto'], ['on', 'onorevole'], ['sen', 'senatore']],
  es: [['1', '1o', 'primero'], ['hda', 'hacienda'], ['nte', 'norte'], ['lib', 'libramiento'], ['ote', 'oriente'], ['pte', 'poniente'], ['diag', 'diagonal'], ['cam', 'camino'], ['tra', 'travesia'], ['s', 'san'], ['sta', 'santa'], ['sto', 'santo'], ['gral', 'general', 'gl'], ['dr', 'doctor'], ['cap', 'capitan'], ['cmte', 'comandante'], ['ntra', 'nuestra'], ['sra', 'senora'], ['prof', 'profesor'], ['pdte', 'presidente'], ['ing', 'ingeniero'], ['lic', 'licenciado'], ['hnos', 'hermanos'], ['fco', 'francisco'], ['alc', 'alcalde'], ['vg', 'virgen'], ['pol', 'poligono'], ['ind', 'industrial'], ['ma', 'maria'], ['feb', 'febrero'], ['glez', 'gonzalez'], ['hdez', 'hernandez'], ['mpio', 'municipio']],
  pt: [['1', '1o', 'primeiro'], ['d', 'dom', 'dona'], ['poe', 'poeta'], ['s', 'sao', 'santo'], ['sta', 'santa'], ['sto', 'santo'], ['dr', 'doutor'], ['gen', 'general'], ['prof', 'professor'], ['eng', 'engenheiro'], ['alm', 'almirante'], ['mal', 'marechal'], ['pe', 'padre'], ['cel', 'coronel'], ['n s', 'nossa senhora'], ['arq', 'arquiteto', 'arquitecto'], ['maj', 'major']],
  pl: [['prym', 'prymasa'], ['sw', 'swietego', 'swietej'], ['ks', 'ksiedza'], ['bp', 'biskupa'], ['gen', 'generala'], ['marsz', 'marszalka'], ['dr', 'doktora'], ['prof', 'profesora'], ['plk', 'pulkownika'], ['por', 'porucznika'], ['kpt', 'kapitana'], ['mjr', 'majora'], ['kard', 'kardynala'], ['pplk', 'podpulkownika'], ['rtm', 'rotmistrza'], ['bl', 'blogoslawionego', 'blogoslawionej'], ['wl', 'wladyslawa'], ['im', 'imienia'], ['ppor', 'podporucznika'], ['abp', 'arcybiskupa']],
  lt: [['sv', 'sventojo', 'sventosios'], ['kun', 'kunigo'], ['kard', 'kardinolo'], ['vysk', 'vyskupo'], ['gen', 'generolo'], ['prof', 'profesoriaus'], ['dr', 'daktaro']],
  lv: [['kr', 'krisjana'], ['sv', 'sveta']],
  bg: [['gen', 'general'], ['prof', 'profesor'], ['sv', 'sveti', 'sveta'], ['akad', 'akademik'], ['arh', 'arhitekt'], ['polk', 'polkovnik'], ['kap', 'kapitan'], ['inz', 'inzener'], ['hr', 'hristo'], ['iv', 'ivan'], ['al', 'aleksandr'], ['d r', 'doktor', 'dr']],
  cs: [['sv', 'svateho', 'svate'], ['gen', 'generala'], ['dr', 'doktora'], ['kpt', 'kapitana'], ['plk', 'plukovnika'], ['prof', 'profesora'], ['csl', 'ceskoslovenske', 'cs'], ['fr', 'frantiska'], ['ant', 'antonina'], ['jos', 'josefa'], ['jar', 'jaroslava'], ['svat', 'svatopluka']],
  sk: [['sv', 'svateho', 'svatej'], ['gen', 'generala'], ['dr', 'doktora'], ['kpt', 'kapitana'], ['plk', 'plukovnika'], ['prof', 'profesora'], ['csl', 'ceskoslovenskej', 'cs'], ['arm', 'armady'], ['slov', 'slovenskeho'], ['nar', 'narodneho'], ['pov', 'povstania'], ['snp', 'slovenskeho narodneho povstania']],
  // Croatia's register has `Šet. Marka Marojice` and `Ob. kneza Domagoja` beside the words in full.
  hr: [['sv', 'svetog', 'svete', 'svetoga', 'sveti', 'sveta'], ['dr', 'doktora'], ['kr', 'kralja'], ['kn', 'kneza'], ['gen', 'generala'], ['prof', 'profesora'], ['bl', 'blazenog', 'blazene'], ['set', 'setaliste'], ['ob', 'obala']],
  sl: [['sv', 'svetega', 'svete', 'sveti', 'sveta'], ['dr', 'doktorja'], ['gen', 'generala'], ['prof', 'profesorja'], ['n h', 'narodnega heroja'], ['nh', 'narodnega heroja']],
  sr: [['sv', 'svetog', 'svete', 'sveti', 'sveta'], ['dr', 'doktora'], ['kr', 'kralja'], ['kn', 'kneza'], ['gen', 'generala'], ['prof', 'profesora'], ['vojv', 'vojvode']],
  tl: [
    ['edsa', 'epifanio de los santos ave', 'epifanio de los santos'],
    ['nlex', 'north luzon expy', 'north luzon expressway'],
    ['slex', 'south luzon expy', 'south luzon expressway'],
    ['c 5', 'c5', 'circumferential rd 5'],
    ['jp', 'j p', 'jose p'],
    ['dr', 'doctor'],
    ['engr', 'engineer'],
    ['atty', 'attorney'],
    ['fr', 'father'],
    ['sr', 'senior'],
    ['jr', 'junior'],
  ],
}

/**
 * Words that people shorten and registers write out, by language, folded: a
 * query is asked again with the word in full, and never the other way around.
 * Most stand last, but are no street types there: Broad Green has none (#476).
 * Not `est`, which is the east in Canada. Portugal writes the end of a word
 * after a dot, which folds to words of their own: `Q.ta`, `Eng.º` (#488).
 */
const WRITTEN_OUT: Readonly<Partial<Record<Language, Readonly<Record<string, readonly string[]>>>>> = {
  de: { bhf: ['bahnhof'], hbf: ['hauptbahnhof'] },
  en: {
    bldgs: ['buildings'], cft: ['croft'], clo: ['close'], cnr: ['corner'], cotts: ['cottages'], ctyd: ['courtyard'], drv: ['drive'], gdn: ['garden'],
    grn: ['green'], grv: ['grove'], hl: ['hill'], hse: ['house'], hts: ['heights'], mdw: ['meadow'], mdws: ['meadows'], mws: ['mews'], pk: ['park'], plc: ['place'],
    rw: ['row'], vw: ['view'], wk: ['walk'], wlk: ['walk'], yd: ['yard'],
  },
  fr: { gr: ['grande', 'grand'] },
  pt: {
    'b o': ['bairro'], 'dr a': ['doutora'], 'eng a': ['engenheira'], 'eng o': ['engenheiro'], 'arq o': ['arquiteto', 'arquitecto'], 'c te': ['comandante'], 'n a s a': ['nossa senhora'], 'n sra': ['nossa senhora'],
    'prof a': ['professora'], 'q ta': ['quinta'], 'sr a': ['senhora'], 'st a': ['santa'], 'st o': ['santo'], 't te': ['tenente'], 'v a': ['vila'],
  },
}

/** Most words of a short form in `WRITTEN_OUT`, by language. */
const MOST_WRITTEN_OUT = new Map(Object.entries(WRITTEN_OUT).map(([language, forms]) => [language, Math.max(...Object.keys(forms).map(form => form.split(' ').length))]))

/** Shortened endings of a glued name that other names end in as well (`Nyhavn`), with the ending in full. */
const SHORT_NAME_ENDINGS: Readonly<Partial<Record<Language, Readonly<Record<string, string>>>>> = {
  no: { vn: 'veien' },
  sv: { g: 'gatan', v: 'vagen' },
}

/**
 * Small words that names are written with in one word or two, by language,
 * folded: Toulouse has a Rue Lafayette and Paris a Rue la Fayette, Dallas a
 * McKinney Avenue that people type as `mc kinney`.
 */
const JOINED_WORDS: Readonly<Partial<Record<Language, readonly string[]>>> = {
  en: ['d', 'de', 'la', 'le', 'mac', 'mc', 'o', 'van'],
  fr: ['d', 'de', 'du', 'la', 'le', 'mac'],
  it: ['d', 'de', 'di', 'la', 'lo', 'monte'],
}

/**
 * Those of them that are also written apart where people type one word, folded:
 * Milan's register has Via Monte Napoleone, its metro and its shops
 * Montenapoleone (#467).
 */
const APART_WORDS: Readonly<Partial<Record<Language, readonly string[]>>> = {
  it: ['monte'],
}

/** Letters of the word after such a small word. */
const MIN_JOINED_LETTERS = 4
/** Most spellings with two words joined a query is asked with. */
const MAX_JOINED_SPELLINGS = 2

/** Letters of the name before such an ending. */
const MIN_NAME_LETTERS = 4
/** Most other spellings a query is asked with. */
const MAX_OTHER_SPELLINGS = 3

interface Shortened {
  /** Where it stands in the words, and how many it takes. */
  at: number
  length: number
  others: readonly string[]
}

/** `shortenedIn` of a query's words, by country: every candidate of one asks for the same. */
const known = new WeakMap<readonly string[], Map<string, readonly Shortened[]>>()

function shortenedOf(words: readonly string[], { code, languages }: CountryProfile): readonly Shortened[] {
  let byCountry = known.get(words)
  if (!byCountry)
    known.set(words, byCountry = new Map())
  let shortened = byCountry.get(code)
  if (!shortened)
    byCountry.set(code, shortened = shortenedIn(words, languages))
  return shortened
}

function shortenedIn(words: readonly string[], languages: readonly Language[]): Shortened[] {
  const found: Shortened[] = []
  // Only the first such ending is the street's: Göteborg ends in `g` as well.
  let ended = false
  for (let at = 0; at < words.length; at++) {
    const others = new Set<string>()
    let length = 1
    for (const language of languages) {
      for (const forms of SHORT_WORDS[language] ?? []) {
        const form = forms.find((form) => {
          const parts = form.split(' ')
          return parts.length >= length && parts.every((part, i) => words[at + i] === part)
        })
        if (form === undefined)
          continue
        const taken = form.split(' ').length
        if (taken > length) {
          others.clear()
          length = taken
        }
        for (const other of forms) {
          if (other !== form)
            others.add(other)
        }
      }
      for (let taken = MOST_WRITTEN_OUT.get(language) ?? 0; taken >= length; taken--) {
        const full = WRITTEN_OUT[language]![taken === 1 ? words[at]! : words.slice(at, at + taken).join(' ')]
        if (!full || at + taken > words.length)
          continue
        if (taken > length) {
          others.clear()
          length = taken
        }
        for (const other of full)
          others.add(other)
        break
      }
      for (const day of otherDays(words, at, language))
        others.add(day)
      for (const [ending, full] of Object.entries(SHORT_NAME_ENDINGS[language] ?? {})) {
        const stem = words[at]!.slice(0, -ending.length)
        if (!ended && length === 1 && stem.length >= MIN_NAME_LETTERS && words[at]!.endsWith(ending)) {
          others.add(stem + full)
          ended = true
        }
      }
    }
    if (others.size) {
      found.push({ at, length, others: [...others] })
      at += length - 1
    }
  }
  return found
}

/** Whether one of the words, all but the last, is one that people shorten in the languages of the country, in any of its forms (`gr`, `grosse`). A number is of no language. */
export function hasShortenedWord(words: readonly string[], { languages }: CountryProfile): boolean {
  return shortenedIn(words.slice(0, -1), languages).some(({ at }) => !/^\d/.test(words[at]!))
}

function replaced(words: readonly string[], shortened: readonly Shortened[], choose: (others: readonly string[]) => string | undefined): string[] {
  const out = [...words]
  for (const { at, length, others } of shortened.toReversed()) {
    const other = choose(others)
    if (other !== undefined)
      out.splice(at, length, ...other.split(' '))
  }
  return out
}

/** The words with the one at `at` and the next written together. */
function joinedAt(words: readonly string[], at: number): string[] {
  return [...words.slice(0, at), words[at]! + words[at + 1]!, ...words.slice(at + 2)]
}

/** The words with a small word (`JOINED_WORDS`) and the name after it written together, or two Philippine initials (`j p` -> `jp`), each pair by itself. */
function joinedSpellings(words: readonly string[], languages: readonly Language[]): string[][] {
  const small = new Set(languages.flatMap(language => JOINED_WORDS[language] ?? []))
  const pairInitials = languages.includes('tl')
  return words.flatMap((word, at) => {
    const next = words[at + 1]
    if (next === undefined)
      return []
    const smallJoin = small.has(word) && next.length >= MIN_JOINED_LETTERS && !/\d/.test(next)
    const initialJoin = pairInitials && /^[a-z]$/.test(word) && /^[a-z]$/.test(next)
    return smallJoin || initialJoin ? [joinedAt(words, at)] : []
  }).slice(0, MAX_JOINED_SPELLINGS)
}

/** The two words that one of a query is made of (`APART_WORDS`), or null. */
function apart(word: string, languages: readonly Language[]): [string, string] | null {
  const first = languages.flatMap(language => APART_WORDS[language] ?? []).find(first => word.startsWith(first) && word.length >= first.length + MIN_JOINED_LETTERS)
  return first === undefined ? null : [first, word.slice(first.length)]
}

/** The words with one of them written as two, each by itself. The last may still be typed: `via montenapo`. */
function apartSpellings(words: readonly string[], languages: readonly Language[]): string[][] {
  return words.flatMap((word, at) => {
    const two = apart(word, languages)
    return two ? [words.toSpliced(at, 1, ...two)] : []
  }).slice(0, MAX_JOINED_SPELLINGS)
}

/** The words of a query with two of them written together as a street's name has them (`la fayette`, `lafayette`), or one apart (`montenapoleone`, `monte napoleone`), or null when it has none like that. */
export function joinedAsNamed(words: readonly string[], name: string, country: string): string[] | null {
  const profile = profileFor(country)
  const inName = name.split(' ')
  for (const [at, word] of words.entries()) {
    const two = profile && apart(word, profile.languages)
    if (two && ` ${name}`.includes(` ${two.join(' ')}`))
      return words.toSpliced(at, 1, ...two)
  }
  const at = words.findIndex((word, i) => i < words.length - 1 && inName.includes(word + words[i + 1]!))
  return profile && at >= 0 && joinedSpellings(words.slice(at, at + 2), profile.languages).length ? joinedAt(words, at) : null
}

/**
 * A query's text with its shortened words in their other forms, as the index
 * of `country` spells them, the likeliest first, then with a small word joined
 * to the name after it. Without the last word while it is `typing`. Empty when
 * there is none.
 */
export function otherSpellings(text: string, country: string, typing: boolean): string[] {
  const profile = profileFor(country)
  const words = text.split(' ')
  const done = typing ? words.slice(0, -1) : words
  if (!profile)
    return []
  const joined = [
    ...joinedSpellings(done, profile.languages).map(spelled => [...spelled, ...words.slice(done.length)].join(' ')),
    ...apartSpellings(words, profile.languages).map(spelled => spelled.join(' ')),
  ]
  const shortened = shortenedIn(done, profile.languages)
  if (!shortened.length)
    return joined
  const spelled = (which: readonly Shortened[], n: number): string =>
    canonicalWords([...replaced(done, which, others => others[n] ?? others[0]), ...words.slice(done.length)], profile, { keepLast: typing }).join(' ')
  // Every such word in its other form, or one alone: the register has `Obala sv. Jurja`.
  const spellings = [spelled(shortened, 0), ...shortened.map(one => spelled([one], 0)), ...Array.from({ length: MAX_OTHER_SPELLINGS - 1 }, (_, n) => spelled(shortened, n + 1))]
  const distinct = [...new Set(spellings)].filter(spelling => spelling !== text).slice(0, MAX_OTHER_SPELLINGS)
  return [...new Set([...distinct, ...joined])].filter(spelling => spelling !== text)
}

/** The words of a query with those it shortens, or writes out, in the form a street's name has them, or null when that changes nothing. */
export function spelledAsNamed(words: readonly string[], name: string, country: string): string[] | null {
  const profile = profileFor(country)
  if (!profile)
    return null
  const inName = ` ${name} `
  if (!shortenedOf(words, profile).length)
    return null
  const shortened = shortenedOf(words, profile).filter(({ at, length }) => !inName.includes(` ${words.slice(at, at + length).join(' ')} `))
  let changed = false
  const spelled = replaced(words, shortened, (others) => {
    const own = others.map(other => canonicalWords(other.split(' '), profile).join(' ')).find(other => inName.includes(` ${other} `))
    changed ||= own !== undefined
    return own
  })
  return changed ? spelled : null
}

/** How `word`, folded and in full, is shortened in a language: `ks` for księdza. */
export function shortFormsOf(word: string, language: Language): string[] {
  return (SHORT_WORDS[language] ?? []).filter(([, ...full]) => full.includes(word)).map(([short]) => short!)
}
