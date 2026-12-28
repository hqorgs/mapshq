/** The words that tell no street from another, and what is left of a query without the words nothing has. */

import { foldText } from './normalize'
import { PROFILES } from './profiles'

/** Words that name no street: its type, a direction, an article (`rue`, `via`, `n`, `de`), in any country's writing. */
export const COMMON_WORDS: ReadonlySet<string> = new Set(PROFILES.flatMap(profile => [
  ...profile.streetTypes,
  ...profile.words,
  ...profile.optionalWords.between,
  ...profile.optionalWords.articles,
].flat()).map(foldText).filter(word => /^[a-z]+$/.test(word)))

/**
 * How many of a query's words are left at least when those at its end are
 * dropped (`StreetHypothesis.dropTokens`): one that says something. `st` of
 * `st finbars rd saukvile` is on millions of streets, none of them meant, and
 * ranking them all takes the engine more than a second (#411).
 */
export const leastKept = (tokens: readonly string[]): number => tokens.length > 1 && COMMON_WORDS.has(tokens[0]!) ? 2 : 1
