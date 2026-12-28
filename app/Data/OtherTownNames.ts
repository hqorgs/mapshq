/**
 * Which names of a town in other languages the search should know (#424), for
 * `scripts/town-names.ts`.
 *
 * Kept is a name GeoNames gives a language to, in the country's own languages,
 * those of its regions and neighbours, and English.
 *
 * Left out is a name the streets already have, one that a second town goes by
 * or that some street of the country has as its town, one too short to be told
 * from a word, and a word that many streets have in their name.
 */
import type { PlaceNames } from './PlaceNames'
import { nameForms } from '../Search/CountryProfile'
import { foldText } from '../Search/normalize'
import { profileFor } from '../Search/profiles'

/** Spoken in a part of the country, or by those who write to it, beside its profile's languages. */
const ALSO_SPOKEN: Readonly<Record<string, readonly string[]>> = {
  AT: ['sl', 'hr', 'hu'],
  CA: ['fr'],
  CH: ['rm'],
  CZ: ['de'],
  DE: ['da'],
  EE: ['de'],
  FI: ['se'],
  FR: ['br', 'eu', 'co', 'oc', 'de'],
  GB: ['cy', 'gd', 'ga'],
  HR: ['it'],
  HU: ['de', 'sk'],
  IE: ['ga'],
  IT: ['fr', 'sl'],
  LT: ['pl'],
  LV: ['de'],
  NL: ['fy'],
  NO: ['se'],
  PL: ['de'],
  RO: ['hu', 'de'],
  RS: ['hu'],
  SE: ['fi', 'se'],
  SI: ['it', 'hu'],
  SK: ['hu'],
}

/** Where a second language is an official one, its names stand on the signs of small towns too. */
const ON_THE_SIGNS: ReadonlySet<string> = new Set(['BE', 'CH', 'ES', 'FI', 'GB', 'IE', 'IT', 'LU', 'RO', 'RS', 'SI', 'SK'])
const SMALL_TOWN = 1_000
const TOWN = 15_000
const SHORTEST = 4
/** A name on this share of the town's streets is known already. */
const KNOWN_SHARE = 0.3
/** In more street names than this, and than this share of the town's own streets, it is a word rather than a town: streets are called after Hull too. */
export const WORD_IN_STREETS = 20
const WORD_SHARE = 0.2

export const townNameLanguages = (country: string): string[] => [...new Set([...profileFor(country)?.languages ?? [], ...ALSO_SPOKEN[country] ?? [], 'en'])]

/** People a town needs for its other names to be listed. */
export const leastPeople = (country: string): number => ON_THE_SIGNS.has(country) ? SMALL_TOWN : TOWN

/** A town with the streets that have its name, or one of its other names, near it. */
export interface NamedTown {
  country: string
  name: string
  names: PlaceNames
  streets: number
  /** The town each street shows (its first name, folded), and how many show it. */
  shown: ReadonlyMap<string, number>
  /** Every name those streets are found by, and how many have it. */
  found: ReadonlyMap<string, number>
}

/**
 * The name a street gives its town, or undefined where it is another's: one of
 * `names`, or the town's own (the first) before a part of it, as Slovakia's
 * register writes `Košice-Staré Mesto`.
 */
export function townOfStreet(locality: readonly string[], names: readonly string[]): string | undefined {
  if (locality.some(name => names.includes(name)))
    return locality[0]
  const own = names[0]!
  return locality.some(name => name.startsWith(`${own} `)) ? own : undefined
}

/** The names of a town in a language, folded, without its own. */
export function foreignNames(country: string, name: string, names: PlaceNames | undefined): string[] {
  const own = new Set(nameForms(name, profileFor(country)))
  return [...new Set((names?.names ?? []).map(foldText))].filter(other => other.length >= SHORTEST && !own.has(other))
}

/**
 * Per country the register's name and the other names, both folded and in
 * order. `streetsOf` says how many streets of the country have a name as their
 * town, `calledSo` how many have it in their own.
 */
export function chosenTownNames(towns: readonly NamedTown[], streetsOf: (country: string, name: string) => number, calledSo: (country: string, name: string) => number = () => 0): Record<string, Record<string, string[]>> {
  const meant = new Map<string, Set<string>>()
  for (const town of towns) {
    const register = [...town.shown].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
    if (!register)
      continue
    for (const other of foreignNames(town.country, town.name, town.names)) {
      const here = town.found.get(other) ?? 0
      if (here > town.streets * KNOWN_SHARE || ` ${register} `.includes(` ${other} `) || calledSo(town.country, other) > Math.max(WORD_IN_STREETS, town.streets * WORD_SHARE))
        continue
      const key = `${town.country}|${other}`
      const towns = meant.get(key) ?? new Set<string>()
      meant.set(key, towns.add(streetsOf(town.country, other) > here ? '' : register))
    }
  }
  const out: Record<string, Record<string, string[]>> = {}
  for (const [key, registers] of [...meant].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const [register] = registers
    if (registers.size !== 1 || !register)
      continue
    const [country, other] = key.split('|') as [string, string];
    ((out[country] ??= {})[register] ??= []).push(other)
  }
  return Object.fromEntries(Object.entries(out).map(([country, names]) => [country, Object.fromEntries(Object.entries(names).sort((a, b) => a[0] < b[0] ? -1 : 1))]))
}
