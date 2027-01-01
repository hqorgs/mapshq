/**
 * The largest towns of every country, kept in memory (#285).
 *
 * An engine completes a half-typed word to a few of the words that start with
 * it, over all countries and fields together: for `mar` those are streets and
 * villages called Marie and Martin, never Marseille. More of them cost time on
 * every keystroke (#6). A few dozen towns a country cost one small query when a
 * release starts serving, and nothing after.
 */

import type { StreetDocument, StreetIndex } from './StreetIndex'
import { editDistance } from './MemoryStreetIndex'
import { PROFILE_COUNTRIES } from './profiles'
import { haversineMeters } from './StreetIndex'

/** How many towns are kept of each country: down to about 100,000 people in a large one. */
export const BIG_TOWNS_PER_COUNTRY = 50

/** How much more a town weighs than one with a third of its people (`placeImportance`). */
const THREE_TIMES_THE_PEOPLE = 40_000

/** How far from the middle of a large town its streets may be: San Pedro is 35 km from the middle of Los Angeles. */
const TOWN_REACH_M = 50_000

/** Least letters of a region's name that may have one wrong. */
const MIN_MISSPELT_REGION = 4

export class BigTowns {
  private readonly towns: ReadonlyArray<{ document: StreetDocument, names: readonly string[] }>

  constructor(documents: readonly StreetDocument[]) {
    this.towns = [...documents]
      .sort((a, b) => b.importance - a.importance || (a.id < b.id ? -1 : 1))
      .map(document => ({ document, names: [...new Set([document.name, ...(document.name_alt ?? [])])] }))
  }

  get size(): number {
    return this.towns.length
  }

  /** The countries with a town of this name (folded). */
  countriesOf(name: string): string[] {
    return [...new Set(this.towns.filter(({ names }) => names.includes(name)).map(({ document }) => document.country))]
  }

  /**
   * Whether the town of this name (folded) in one country is far larger than
   * any in the other (#462): London in England, and not the one in Ontario. A
   * town that is not kept is at most as large as the smallest that is, and
   * mostly far smaller: Birmingham in Alabama.
   */
  isFarLarger(name: string, country: string, other: string): boolean {
    const weighs = (code: string): number | undefined => this.towns.find(({ document, names }) => document.country === code && names.includes(name))?.document.importance
    const own = weighs(country)
    if (own === undefined)
      return false
    const theirs = weighs(other)
    const least = this.towns.findLast(({ document }) => document.country === other)?.document.importance
    return theirs !== undefined ? own >= theirs + THREE_TIMES_THE_PEOPLE : least !== undefined && own >= least
  }

  /**
   * Whether a street lies in a far larger town of this name (folded) than
   * another street does: in another country (`isFarLarger`), or in the same
   * one, where Main Street in Boston, Massachusetts, is not that of the hamlet
   * Boston in Indiana (#326).
   */
  isInFarLarger(name: string, street: Pick<StreetDocument, 'country' | 'location'>, other: Pick<StreetDocument, 'country' | 'location'>): boolean {
    if (street.country !== other.country)
      return this.isFarLarger(name, street.country, other.country)
    const called = this.towns.filter(({ document, names }) => document.country === street.country && names.includes(name))
    const townOf = ({ location }: Pick<StreetDocument, 'location'>): StreetDocument | undefined => called.find(({ document }) => haversineMeters(document.location, location) <= TOWN_REACH_M)?.document
    const own = townOf(street)
    if (!own)
      return false
    const theirs = townOf(other)
    return !theirs || (theirs !== own && own.importance >= theirs.importance + THREE_TIMES_THE_PEOPLE)
  }

  /** Whether `text` (folded) begins the name of a region of the country, or is one with a letter wrong: `bragan`, `jonkkoping`. */
  hasRegionLike(text: string, country: string): boolean {
    return this.towns.some(({ document }) => document.country === country && !!document.region?.some(region => region.startsWith(text) || (text.length >= MIN_MISSPELT_REGION && editDistance(text, region, 1) === 1)))
  }

  /** Towns with a name that starts with `text` (folded), the largest first. */
  startingWith(text: string, countries?: readonly string[]): StreetDocument[] {
    return this.towns
      .filter(({ document, names }) => (!countries?.length || countries.includes(document.country)) && names.some(name => name.startsWith(text)))
      .map(({ document }) => document)
  }
}

/** Reads the towns of the release `index` serves; undefined for an engine that cannot list them. */
export async function loadBigTowns(index: StreetIndex, countries: readonly string[] = PROFILE_COUNTRIES): Promise<BigTowns | undefined> {
  const documents = await index.largestTowns?.(countries, BIG_TOWNS_PER_COUNTRY)
  return documents && new BigTowns(documents)
}
