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
  da: [['gl', 'gammel', 'gamle'], ['ndr', 'nordre'], ['sdr', 'sondre', 'sonder'], ['nr', 'norre'], ['vestr', 'vestre'], ['boul', 'boulevard'], ['ostr', 'ostre'], ['kgs', 'kongens'], ['skt', 'sankt', 'sct', 'sanct'], ['st', 'store'], ['ll', 'lille']],
  no: [['gl', 'gamle'], ['st', 'sankt', 'store'], ['ndr', 'nordre'], ['sdr', 'sondre'], ['kr', 'kristian']],
  sv: [['n', 'norra'], ['s', 'sodra'], ['o', 'ostra'], ['v', 'vastra'], ['st', 'stora', 'sankt'], ['s t', 'sankt', 'st'], ['l', 'lilla'], ['g', 'gamla']],
  nl: [['just', 'justus'], ['mgr', 'monseigneur'], ['nwe', 'nieuwe'], ['nz', 'nieuwezijds'], ['n z', 'nieuwezijds'], ['oz', 'oudezijds'], ['o z', 'oudezijds'], ['gr', 'grote'], ['kl', 'kleine'], ['burg', 'burgemeester'], ['gen', 'generaal'], ['kon', 'koningin', 'koning'], ['prof', 'professor'], ['ds', 'dominee'], ['dr', 'doctor', 'dokter']],
  de: [['fr', 'friedrich'], ['gr', 'grosse', 'grosser'], ['kl', 'kleine', 'kleiner'], ['gen', 'general'], ['dr', 'doktor'], ['prof', 'professor'], ['bgm', 'burgermeister'], ['wr', 'wiener'], ['u', 'untere', 'unterer'], ['o', 'obere', 'oberer'], ['d', 'der', 'den', 'dem']],
  lb: [['jos', 'joseph', 'josef'], ['zi', 'zone industrielle'], ['za', 'zone d activites']],
  et: [['t', 'tanav']],
  hu: [['ltp', 'lakotelep'], ['szt', 'szent'], ['dr', 'doktor'], ['gr', 'grof']],
  ro: [['sf', 'sfantul', 'sfanta', 'sfintii'], ['dr', 'doctor'], ['gen', 'general'], ['prof', 'profesor'], ['ing', 'inginer'], ['col', 'colonel'], ['cpt', 'capitan'], ['mr', 'maior'], ['lt', 'locotenent']],
  el: [['ag', 'agiou', 'agias', 'agion']],
  en: [['gt', 'great'], ['grt', 'great'], ['upr', 'upper'], ['lwr', 'lower'], ['lr', 'lower'], ['lt', 'little'], ['lk', 'lake'], ['rnch', 'ranch'], ['nth', 'north'], ['sth', 'south'], ['ste', 'sainte'], ['twp', 'township'], ['co', 'county'], ['cr', 'county road'], ['sr', 'state route', 'state road']],
  fr: [['sent', 'sentier'], ['ctre', 'centre'], ['cr', 'cours'], ['zi', 'zone industrielle'], ['gal', 'general'], ['gen', 'general'], ['mal', 'marechal'], ['cdt', 'commandant'], ['cne', 'capitaine'], ['col', 'colonel'], ['lt', 'lieutenant'], ['dr', 'docteur'], ['prof', 'professeur'], ['pdt', 'president'], ['gd', 'grand'], ['gde', 'grande'], ['pt', 'petit'], ['pte', 'petite'], ['vx', 'vieux'], ['n d', 'notre dame'], ['nd', 'notre dame'], ['2', 'deux'], ['3', 'trois'], ['4', 'quatre'], ['5', 'cinq'], ['7', 'sept'], ['9', 'neuf'], ['12', 'douze']],
  it: [['s', 'san', 'santa', 'sant'], ['f lli', 'fratelli'], ['gen', 'generale'], ['dott', 'dottor'], ['prof', 'professor'], ['cap', 'capitano'], ['col', 'colonnello'], ['mons', 'monsignor'], ['card', 'cardinale']],
  es: [['hda', 'hacienda'], ['nte', 'norte'], ['lib', 'libramiento'], ['ote', 'oriente'], ['pte', 'poniente'], ['diag', 'diagonal'], ['cam', 'camino'], ['tra', 'travesia'], ['s', 'san'], ['sta', 'santa'], ['sto', 'santo'], ['gral', 'general'], ['dr', 'doctor'], ['cap', 'capitan'], ['cmte', 'comandante'], ['ntra', 'nuestra'], ['sra', 'senora'], ['prof', 'profesor'], ['pdte', 'presidente'], ['ing', 'ingeniero'], ['lic', 'licenciado'], ['hnos', 'hermanos'], ['fco', 'francisco']],
  pt: [['1', 'primeiro'], ['d', 'dom', 'dona'], ['poe', 'poeta'], ['s', 'sao', 'santo'], ['sta', 'santa'], ['sto', 'santo'], ['dr', 'doutor'], ['gen', 'general'], ['prof', 'professor'], ['eng', 'engenheiro'], ['alm', 'almirante'], ['mal', 'marechal'], ['pe', 'padre'], ['cel', 'coronel'], ['n s', 'nossa senhora']],
  pl: [['prym', 'prymasa'], ['sw', 'swietego', 'swietej'], ['ks', 'ksiedza'], ['bp', 'biskupa'], ['gen', 'generala'], ['marsz', 'marszalka'], ['dr', 'doktora'], ['prof', 'profesora'], ['plk', 'pulkownika'], ['por', 'porucznika'], ['kpt', 'kapitana'], ['mjr', 'majora']],
  cs: [['sv', 'svateho', 'svate'], ['gen', 'generala'], ['dr', 'doktora'], ['kpt', 'kapitana'], ['plk', 'plukovnika']],
  sk: [['sv', 'svateho', 'svatej'], ['gen', 'generala'], ['dr', 'doktora'], ['kpt', 'kapitana'], ['plk', 'plukovnika']],
  // Croatia's register has `Šet. Marka Marojice` and `Ob. kneza Domagoja` beside the words in full.
  hr: [['sv', 'svetog', 'svete', 'svetoga', 'sveti', 'sveta'], ['dr', 'doktora'], ['kr', 'kralja'], ['kn', 'kneza'], ['gen', 'generala'], ['prof', 'profesora'], ['bl', 'blazenog', 'blazene'], ['set', 'setaliste'], ['ob', 'obala']],
  sl: [['sv', 'svetega', 'svete', 'sveti', 'sveta'], ['dr', 'doktorja'], ['gen', 'generala'], ['prof', 'profesorja'], ['n h', 'narodnega heroja'], ['nh', 'narodnega heroja']],
  sr: [['sv', 'svetog', 'svete', 'sveti', 'sveta'], ['dr', 'doktora'], ['kr', 'kralja'], ['kn', 'kneza'], ['gen', 'generala'], ['prof', 'profesora'], ['vojv', 'vojvode']],
}

/** Shortened endings of a glued name that other names end in as well (`Nyhavn`), with the ending in full. */
const SHORT_NAME_ENDINGS: Readonly<Partial<Record<Language, Readonly<Record<string, string>>>>> = {
  no: { vn: 'veien' },
  sv: { g: 'gatan', v: 'vagen' },
}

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

/**
 * A query's text with its shortened words in their other forms, as the index
 * of `country` spells them, the likeliest first. Without the last word while
 * it is `typing`. Empty when there is none.
 */
export function otherSpellings(text: string, country: string, typing: boolean): string[] {
  const profile = profileFor(country)
  const words = text.split(' ')
  const done = typing ? words.slice(0, -1) : words
  const shortened = profile ? shortenedIn(done, profile.languages) : []
  if (!profile || !shortened.length)
    return []
  const spelled = (which: readonly Shortened[], n: number): string =>
    canonicalWords([...replaced(done, which, others => others[n] ?? others[0]), ...words.slice(done.length)], profile, { keepLast: typing }).join(' ')
  // Every such word in its other form, or one alone: the register has `Obala sv. Jurja`.
  const spellings = [spelled(shortened, 0), ...shortened.map(one => spelled([one], 0)), ...Array.from({ length: MAX_OTHER_SPELLINGS - 1 }, (_, n) => spelled(shortened, n + 1))]
  return [...new Set(spellings)].filter(spelling => spelling !== text).slice(0, MAX_OTHER_SPELLINGS)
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
