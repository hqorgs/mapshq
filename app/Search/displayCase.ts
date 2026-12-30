/**
 * Display casing for names a source writes in capitals only (#52). Several
 * US registers (Massachusetts, many NAD contributors) publish `AGUADILLA
 * STREET`, `BOSTON`; a result line in capitals reads as a shout and matches
 * no other source. A name with any lower-case letter is the source's own
 * spelling and is left alone, with three exceptions (#236, #318), all for registers
 * that keep the parts of a name in separate columns: a street type in
 * capitals (`Main ST`), and any word in capitals where the caller knows the
 * place writes its names that way (`MAIN Street`, but not `JFK Drive`), and
 * in English, French and Spanish a word of four letters or more that reads as
 * a word: `CHURCH Street`, `Rue Simone VEIL`, but not `BNSF Road`.
 *
 * The rules are the ones postal styles use for Latin-script names: each word
 * capitalised; joining words of the profile's languages in lower case except
 * first (`Avenue of the Americas`, `Rue de la Paix`); ordinals in lower case
 * after the digits (`1st`); compass points, single letters, Roman numerals
 * and anything holding a digit kept as written (`NW`, `E`, `II`, `US-1`);
 * in English also route codes and a few initials (`FM 1960`, `Route EE`, `JFK`);
 * `Mc` and `O'` names in English (`McDonald`, `O'Brien`); elided articles in
 * French and Italian (`l'Église`, `d'Arc`). `St. John'S`, as software writes
 * that takes the apostrophe for a word's end, is St. John's in any language.
 *
 * A word behind a dot is a word of its own (#375): `VIA A.BULGARELLI` is Via A.
 * Bulgarelli and `1.mája` 1. mája, by their initials as by a number. A name with no
 * capital at all (`rue du général lambert`, in France) is cased like one in capitals.
 */

import type { Language } from './profiles/languages'

/** Joining words written in lower case inside a name, per language. */
const JOINING_WORDS: Partial<Record<Language, readonly string[]>> = {
  en: ['of', 'the', 'and', 'at', 'on', 'in'],
  fr: ['de', 'du', 'des', 'la', 'le', 'les', 'aux', 'au', 'et', 'sur', 'sous', 'en'],
  es: ['de', 'del', 'la', 'las', 'los', 'el', 'y'],
  ca: ['de', 'del', 'la', 'les', 'els', 'i'],
  pt: ['de', 'da', 'do', 'das', 'dos', 'e'],
  it: ['di', 'del', 'della', 'dei', 'delle', 'degli', 'e'],
  nl: ['van', 'de', 'der', 'den', 'het', 'en', 'op', 'aan'],
  el: ['και', 'του', 'της', 'των'],
  no: ['i', 'på', 'ved', 'og', 'av'],
  da: ['i', 'på', 'ved', 'og', 'af'],
  sv: ['i', 'på', 'vid', 'och', 'av'],
  de: ['am', 'an', 'der', 'den', 'dem', 'des', 'im', 'in', 'zum', 'zur', 'bei', 'auf', 'und', 'von'],
}

/** Languages whose word for "in" is one letter, which otherwise reads as a numeral. */
const IN_IS_I: readonly Language[] = ['no', 'da', 'sv']

/** Elided articles before an apostrophe, written in lower case inside a name. */
const ELIDED: Partial<Record<Language, readonly string[]>> = {
  fr: ['l', 'd'],
  it: ['l', 'd', 'dell', 'all', 'sull', 'nell'],
}

const COMPASS = new Set(['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW', 'NNE', 'NNW', 'ENE', 'ESE', 'SSE', 'SSW', 'WNW', 'WSW'])
const ROMAN = /^(?=[IVX]{2,})X{0,3}(?:IX|IV|V?I{0,3})$/
/** Ordinal endings written after the digits, per language (`1ST` to `1st`, `3E` to `3e`). */
const ORDINALS: Partial<Record<Language, readonly string[]>> = {
  en: ['ST', 'ND', 'RD', 'TH'],
  fr: ['ER', 'RE', 'E', 'EME', 'ÈME'],
  el: ['Η', 'ΗΣ', 'ΟΥ', 'ΑΣ'],
}
/** English and Philippine initials that are said as letters or as one name, never as a word. */
const INITIALS = new Set(['US', 'JFK', 'MLK', 'FDR', 'LBJ', 'VFW', 'NASA', 'EDSA', 'NLEX', 'SLEX', 'SCTEX', 'TPLEX', 'CALAX', 'BGC'])
/** Initials with a vowel, which could pass for a word where the rest of a name is written normally (#318). */
const WORDLIKE_INITIALS = new Set([
  'ACEC', 'AFPA', 'BIA', 'BLM', 'CEA', 'CERN', 'DMC', 'EDF', 'EMS', 'ENSAM', 'IBM', 'IKEA', 'INRA', 'INSA', 'NATO', 'NFS', 'NOAA', 'OPAC', 'OTAN', 'PGA', 'RCA', 'UCLA', 'UNESCO',
  'UNLV', 'UPS', 'URSS', 'USA', 'USAA', 'USAF', 'USF', 'USFS', 'USGS', 'USMC', 'WPA', 'YMCA', 'YWCA', 'ZAC', 'ZAE', 'ZAET', 'ZUP',
])
/** Languages whose registers write the name in capitals beside a type that is not. Elsewhere such a word is an abbreviation (Croatia's `ZAVNOH`). */
const SHOUTING: readonly Language[] = ['en', 'fr', 'es', 'hu', 'ro', 'sv']
/** Languages that write a name's words with capitals; Czech and Croatian ones (`třída 5. května`) do without. */
const TITLED: readonly Language[] = ['ca', 'en', 'es', 'fr', 'it', 'nl', 'pt']
/** Where three or four consonants are initials: Námestie SNP, Ulica PTTK, Avenida CTM. No R or L, which stand for a vowel (`SMRK`). */
const CONSONANTS = /^[BCDFGHJKMNPQSTVWXZ]{3,4}$/
const SAID_BY_LETTER: readonly Language[] = ['cs', 'es', 'pl', 'sk']
/** Short forms of a rank or a type, which are no initials. */
const SHORTENED = new Set(['BVD', 'CJN', 'CMN', 'KPT', 'PSJ', 'SKPT'])
/** A dot with a word right behind it, initials aside (`J.M.Thieles Vej`). */
const RUN_ON = /(?<=[\p{L}\d]\.)(?=\p{L}{3})/gu
/** Small words of a language that stand by themselves behind a dot, too short for the rule above: `PTO.DE PAJARES`. Not Italy's `PROV.LE`. */
const SMALL_RUN_ON: Partial<Record<Language, string>> = { es: 'de|del|la|las|los|el', fr: 'de|du|des|la|le|les', it: 'de|di|del|della|la', nl: 'de|den|van' }
/**
 * Two letters behind a dot in Spanish, where a register cut a word short: `URB.PI S JUST`, `S.UR. LA CREUETA`.
 * The end of a word (`STA.MA`, `PEDR.RO`), doubled letters (`EE.UU.`) and Catalan's `Vil.la` are none.
 */
const SPANISH_CUT_SHORT = /(?<=\p{L}\.)(?<!\p{L}l\.)(?<!(?:^|\P{L})(?:EE|CC|FF|RR|PP|AA|JJ|HH)\.)(?=(?!(?:ma|mo|ro|ra|to|ta|do|da|no|na|co|ca)(?!\p{L}))(\p{L})(?!\1)\p{L}(?![\p{L}\d'’·]))/giu
/** Greece's saint and road behind another short form: `ΠΑΡ.ΑΓ. ΠΑΡΑΣΚΕΥΗΣ`. */
const GREEK_RUN_ON = /(?<=\p{L}\.)(?:αγ|οδ)(?=\.|\s)/giu
/** Initials of which only the first kept its capital: `J.f. Kennedy`, `Rue du 5ème R.i`. */
const HALF_INITIALS = /(?<![\p{L}.])\p{Lu}(?:\.\p{Ll})+(?![\p{L}'’-])/gu
/** A letter by itself beside a dot is an initial (`J.T`, `S.A`, `J.N.A`); two are the end of a word (`PROV.LE`, `Q.TA`). */
const INITIAL = /^\p{L}\.|\.\p{L}(?:\.|$)/u
/** Spanish doubles the letters of a plural: the United States, trade unions, railways, Catholic kings. */
const PLURAL_INITIALS = /^(?:EE\.UU|CC\.OO|FF\.CC|RR\.CC|AA\.VV|JJ\.OO|FF\.AA)$/
/** Three letters alone say little; these are street names. */
const SHORT_NAMES = new Set(['ANN', 'ASH', 'BAY', 'BIG', 'DRY', 'ELK', 'ELM', 'FIR', 'FOX', 'IVY', 'JAY', 'LEE', 'OAK', 'OLD', 'OWL', 'RAY', 'RED', 'RIO', 'SKY', 'SUN'])
/** Road classes written as a code before the road's number (`FM 1960`, `CR 12`). */
const ROUTE_CODES = new Set(['FM', 'RM', 'CR', 'SR', 'SH', 'TR', 'IH'])
/** Canada's rural municipalities and municipal districts (`RM of Dundurn`). */
const RURAL = new Set(['RM', 'MD'])
/** Two letters before `HWY` are a state (`LA Hwy 1`), but for the state highway itself and the county's. */
const NO_STATE = new Set(['ST', 'CO'])
/** Missouri and Wisconsin name roads by a letter or the letter doubled (`Highway EE`). */
const LETTERED_ROUTE = /^(\p{Lu})\1$/u
const HAS_LOWER = /\p{Ll}/u
const HAS_UPPER = /\p{Lu}/u
const CAPITAL_POSSESSIVE = /(?<=\p{Ll}['’])S(?!\p{L})/gu
const HAS_LETTER = /\p{L}/u
/** Serbian `Љ`, `Њ` and `Џ` in capitals, transliterated as if they began a word: `VELjKA`, `NjEGOŠEVA`, `DžONA`. */
const SERBIAN_PAIR = /(?<=[LN])j|(?<=D)ž/g

/** Whether a word in capitals is a name written that way, not initials or a numeral. */
function isShouted(word: string): boolean {
  const name = word.replace(/^\p{L}['’]/u, '')
  return /^\p{Lu}{4,}$/u.test(name) && /[AEIOUYÀ-Ü]/.test(name) && !/^[IVX]+$/.test(name) && !INITIALS.has(name) && !WORDLIKE_INITIALS.has(name)
}

function capitalise(word: string): string {
  // Lower-cased whole, so a Greek final sigma is written as one (`ΑΣ` to `Ας`).
  const [first = '', ...rest] = [...word.toLowerCase()]
  return first.toUpperCase() + rest.join('')
}

/** A word with a capital at its start, and a second one in `McDonald`. */
function named(word: string, languages: readonly Language[]): string {
  return languages.includes('en') && /^MC\p{Lu}{2,}$/u.test(word) ? `Mc${capitalise(word.slice(2))}` : capitalise(word)
}

function caseWord(written: string, first: boolean, languages: readonly Language[], joining: ReadonlySet<string>, next = ''): string {
  // Brackets and quotes around a word are none of it: `CALHETA (SÃO JORGE)`, `NIŠ "PANTELEJ"`.
  const [, before = '', word = '', after = ''] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(written)!
  return before + caseBare(word, first, languages, joining, next) + after
}

function caseBare(word: string, first: boolean, languages: readonly Language[], joining: ReadonlySet<string>, next: string): string {
  if (!HAS_LETTER.test(word))
    return word
  const ordinal = /^(\d+)(\p{Lu}+)$/u.exec(word)
  if (ordinal && languages.some(l => ORDINALS[l]?.includes(ordinal[2]!)))
    return ordinal[1]! + ordinal[2]!.toLowerCase()
  if (!first && word === 'À' && languages.includes('fr'))
    return 'à'
  // `MO I RANA` lies in Rana, and `KARL I` is the first.
  if (!first && word === 'I' && next && languages.some(l => IN_IS_I.includes(l)))
    return 'i'
  if (/\d/.test(word) || COMPASS.has(word) || ROMAN.test(word) || [...word].length === 1)
    return word
  if (languages.includes('en') && (INITIALS.has(word) || LETTERED_ROUTE.test(word) || (ROUTE_CODES.has(word) && /^\d+\p{L}?$/u.test(next)) || (RURAL.has(word) && next.toUpperCase() === 'OF')
    || (/^\p{Lu}{2}$/u.test(word) && !NO_STATE.has(word) && /^(?:HWY|HIGHWAY)$/i.test(next))))
    return word
  if (CONSONANTS.test(word) && !SHORTENED.has(word) && languages.some(l => SAID_BY_LETTER.includes(l)))
    return word
  if (languages.includes('es') && PLURAL_INITIALS.test(word))
    return word
  if (INITIAL.test(word))
    return word.split('.').map((part, i) => [...part].length < 2 ? part : i ? part.toLowerCase() : caseBare(part, first, languages, joining, next)).join('.')
  const lower = word.toLowerCase()
  if (!first && joining.has(lower))
    return lower
  const apostrophe = /^(\p{L}+)(['’])(\p{L}.*)$/u.exec(word)
  if (apostrophe) {
    const [, head, mark, tail] = apostrophe as unknown as [string, string, string, string]
    const elided = languages.some(l => ELIDED[l]?.includes(head.toLowerCase()))
    const headCased = elided && !first ? head.toLowerCase() : named(head, languages)
    // A letter alone ends the word: `ST JOHN'S` is St John's.
    return headCased + mark + (tail.length === 1 ? tail.toLowerCase() : named(tail, languages))
  }
  return named(word, languages)
}

export interface DisplayCaseOptions {
  /** The country's street types (`CountryProfile.streetTypes`), recased inside a name written normally. */
  types?: { has: (word: string) => boolean }
  /** The place's register writes names in capitals, so its words in capitals are no initials. */
  capitals?: boolean
}

const smallRunOns = new Map<string, RegExp | null>()
/** Where a small word of these languages begins right behind a dot. Catalan's `Vil.la`, a `Vil·la` for want of the other dot, is one word. */
function smallRunOn(languages: readonly Language[]): RegExp | null {
  const key = languages.join()
  let found = smallRunOns.get(key)
  if (found === undefined) {
    const words = languages.map(l => SMALL_RUN_ON[l]).filter(Boolean).join('|')
    found = words ? new RegExp(`(?<=\\p{L}\\.)(?<!\\p{L}l\\.)(?=(?:${words})\\s)`, 'giu') : null
    smallRunOns.set(key, found)
  }
  return found
}

/** Puts what a register wrote without its space behind a dot, or in small letters there, in order (#375). */
function besideDots(text: string, languages: readonly Language[]): string {
  let spaced = text.replace(RUN_ON, ' ')
  if (!spaced.includes('.'))
    return spaced
  const small = smallRunOn(languages)
  if (small)
    spaced = spaced.replace(small, ' ')
  if (languages[0] === 'es')
    spaced = spaced.replace(SPANISH_CUT_SHORT, ' ')
  if (languages.includes('el'))
    spaced = spaced.replace(GREEK_RUN_ON, word => ` ${word[0]!.toUpperCase()}${word.slice(1)}`)
  return languages[0] === 'en' || languages[0] === 'fr' ? spaced.replace(HALF_INITIALS, letters => letters.toUpperCase()) : spaced
}

/**
 * `text` in display case when it is written in capitals only; otherwise
 * `text` with only the words `options` names recased. `languages` are the
 * country profile's.
 */
export function displayCase(written: string, languages: readonly Language[] = [], options: DisplayCaseOptions = {}): string {
  const text = written && besideDots(written.replace(CAPITAL_POSSESSIVE, 's'), languages)
  if (!text || !HAS_LETTER.test(text))
    return text
  // Upper-casing would lose an `ß`, and does nothing to letters without case (Hebrew, Amharic).
  const upper = text.toUpperCase()
  if (!HAS_UPPER.test(text) && upper !== text && !text.includes('ß') && languages.some(l => TITLED.includes(l)))
    return displayCase(upper, languages, options)
  // `rue François Perrin` among a town's `Rue …`. Belgium's `de Merodelei` begins with a person's name.
  if (languages[0] === 'fr' && /^\p{Ll}/u.test(text) && text[0] !== upper[0] && (languages.length === 1 || options.types?.has(/^\p{L}+/u.exec(text)![0])))
    return displayCase(text[0]!.toUpperCase() + text.slice(1), languages, options)
  if (languages.includes('sr') && HAS_LOWER.test(text)) {
    // Capitals but for those pairs is a name in capitals (27,248 Serbian addresses, #242).
    const capitals = text.replace(SERBIAN_PAIR, letter => letter.toUpperCase())
    if (!HAS_LOWER.test(capitals))
      return displayCase(capitals, languages, options)
  }
  const mixed = HAS_LOWER.test(text)
  if (mixed && !options.capitals && !options.types)
    return text
  const joining = new Set(languages.flatMap(l => JOINING_WORDS[l] ?? []))
  const mayShout = mixed && !options.capitals && languages.some(l => SHOUTING.includes(l))
  const shouted = mayShout && text.split(/[\s/-]+/).some(word => (isShouted(word) && !options.types?.has(word.toLowerCase())) || (languages.includes('en') && SHORT_NAMES.has(word)))
  // Beside a shouted word its small neighbours are shouted too: `VAN NESS Avenue`, `Rue Jean DE LA ROCHE`.
  const recased = (word: string): boolean => isShouted(word)
    || (languages.includes('en') && SHORT_NAMES.has(word))
    || (shouted && (joining.has(word.toLowerCase()) || (/^\p{Lu}{3}$/u.test(word) && /[AEIOUY]/.test(word) && !INITIALS.has(word) && !WORDLIKE_INITIALS.has(word))))
  const kept = (word: string, first: boolean): boolean => mixed
    && ((HAS_LOWER.test(word) && !(mayShout && isShouted(word))) || !(options.capitals || (mayShout && recased(word)) || (!first && options.types?.has(word.toLowerCase()))))
  // Words are split on spaces and slashes, then hyphens; separators are kept.
  // A hyphenated token with a digit is one code (`US-1`, `I-95`).
  let seen = 0
  const tokens = text.split(/([\s/]+)/)
  return tokens.map((token, i) => {
    if (i % 2 === 1)
      return token
    if (/\d/.test(token) && token.includes('-')) {
      seen++
      // Hungary's years: `48-as tér`, `Október 6-a utca`.
      return languages.includes('hu') && !(mixed && !options.capitals) && /^\d+-(?:AS|ES|OS|ÖS|A|E|I)$/.test(token) ? token.toLowerCase() : token
    }
    return token.split(/(-+)/).map((part, j) => {
      if (j % 2 === 1)
        return part
      const first = seen++ === 0
      // What follows a dash or an opening quote starts anew: `Le Cardenal - La Sesquiere`, `Urbanización "El Pla"`.
      const starts = first || (j === 0 && (/^-+$/.test(tokens[i - 2] ?? '') || /^["“«]/.test(part)))
      return kept(part, first) ? part : caseWord(part, starts, languages, joining, tokens[i + 2])
    }).join('')
  }).join('')
}
