/**
 * The first words of an address, asked for before anyone types them (#343).
 *
 * Everyone in France begins with `rue`, and half a million streets have it: the
 * engine takes 300 to 700 ms for each of `ru`, `rue`, `rue d` and `rue de` the
 * first time, and a few of them at once fill its slots and make everybody else
 * wait. Its answers are kept (`typesense.costlyMs`), also across a deploy
 * (`KeptAnswers`), but not for a new release. So a process that starts serving a
 * release asks for these itself, one at a time and half the time at most.
 */

import type { EngineRound } from './StreetIndex'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { activeRelease, suggestConfig, suggestDeps } from './runtime'
import { suggest } from './suggest'

interface FirstWords { country?: string, words: readonly string[], after: readonly string[] }

const LETTERS = Array.from('abcdefghijklmnopqrstuvwxyz')
const FRENCH = ['de la', 'du', 'des', 'de', 'saint'] as const
const SPANISH = ['de la', 'del'] as const

/**
 * The words the golden addresses of a country begin with, where a type comes
 * before the name, and those that go on after them. Small countries are quick.
 * Then the most common of them without a country, and what any word begins with.
 * The answers outlive the process, so this is asked once for a release: after
 * that a word costs a version a few milliseconds (#393).
 */
export const FIRST_WORDS: readonly FirstWords[] = [
  { country: 'FR', words: ['rue', 'avenue', 'place'], after: FRENCH },
  { country: 'ES', words: ['calle', 'plaza', 'avenida'], after: SPANISH },
  { country: 'IT', words: ['via', 'piazza', 'viale'], after: ['della', 'del'] },
  { country: 'MX', words: ['calle', 'avenida'], after: SPANISH },
  { country: 'PL', words: ['ulica', 'plac', 'aleja'], after: [] },
  { country: 'PT', words: ['rua', 'avenida'], after: ['da', 'do'] },
  { country: 'BE', words: ['rue', 'avenue'], after: FRENCH },
  { country: 'CA', words: ['rue', 'avenue'], after: FRENCH },
  { country: 'CH', words: ['rue'], after: FRENCH },
  { country: 'HR', words: ['ulica'], after: [] },
  { country: 'GB', words: ['west', 'east', 'north', 'south', 'saint'], after: [] },
  { country: 'US', words: ['west', 'east', 'north', 'south', 'saint'], after: [] },
  { words: ['rue', 'calle', 'via', 'ulica', 'rua'], after: ['de la'] },
  { words: ['avenue', 'place', 'plaza', 'piazza', 'saint', 'st', 'west', 'east', 'north', 'south'], after: [] },
  // A letter after a house number, and in the United States two (`1252 wa`): 250 ms each.
  { words: LETTERS, after: [] },
  { country: 'US', words: LETTERS.flatMap(first => LETTERS.map(second => first + second)), after: [] },
]

/** What is typed on the way to `word` and each of `after`: `r`, `ru`, `rue`, `rue d`, `rue de`, ... */
export function typedOnTheWay(word: string, after: readonly string[]): string[] {
  const whole = after.length ? after.map(next => `${word} ${next}`) : [word]
  return [...new Set(whole.flatMap(text => Array.from(text, (_, i) => text.slice(0, i + 1))).filter(text => !text.endsWith(' ')))]
}

/** The first letter of the name that follows: `rue a` to `rue z`, `rue de la a` to `rue de la z`. */
export function nextLetters(word: string, after: readonly string[]): string[] {
  return [word, ...after.map(next => `${word} ${next}`)].flatMap(text => LETTERS.map(letter => `${text} ${letter}`))
}

export interface AskOptions {
  /**
   * Asks for a text as someone in `country` types it. `true` when an answer kept from before was used:
   * quick now, and costly then. A failure is one search not kept.
   */
  ask: (q: string, country?: string) => Promise<unknown>
  /** A word answered faster than this needs no keeping, nor what is typed on the way to it. */
  costlyMs: number
  /** Another release serves by now. */
  isOver?: () => boolean
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** Asks for all of `first`, with and without a house number before it. Returns how many searches that took. */
export async function askFirstWords(first: readonly FirstWords[], options: AskOptions): Promise<number> {
  const now = options.now ?? (() => performance.now())
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  let asked = 0
  const isCostly = async (q: string, country?: string): Promise<boolean> => {
    const start = now()
    const kept = await options.ask(q, country).catch(() => {}) === true
    asked++
    const took = now() - start
    // As long again for the people who are typing.
    await sleep(took)
    return kept || took >= options.costlyMs
  }
  const slow: Array<{ country?: string, texts: string[] }> = []
  for (const { country, words, after } of first) {
    for (const word of words) {
      if (options.isOver?.()) return asked
      if (!await isCostly(word.length > 1 ? word : `1 ${word}`, country)) continue
      for (const text of typedOnTheWay(word, after)) {
        if (options.isOver?.()) return asked
        // One letter alone is no query yet, and after a number it is.
        if (text.length > 1 && text !== word) await isCostly(text, country)
        await isCostly(`1 ${text}`, country)
      }
      if (word.length > 2) slow.push({ country, texts: nextLetters(word, after) })
    }
  }
  // What everyone types comes first, and the letter after it when all of that is known.
  for (const { country, texts } of slow) {
    for (const text of texts) {
      if (options.isOver?.()) return asked
      await isCostly(text, country)
      await isCostly(`1 ${text}`, country)
    }
  }
  return asked
}

/** The time a search has here: nobody waits for it. */
const WARM_DEADLINE_MS = 10_000

let warmed: string | undefined

/**
 * Asks for the first words of the release being served, once, in the
 * background. The readiness probe calls it, so it runs in the server alone and
 * begins before the first visitor of a new version.
 */
export function warmSearch(): void {
  const release = activeRelease()?.id
  if (!config.mapshq.release.warm || !release || warmed === release)
    return
  warmed = release
  const start = performance.now()
  suggestDeps()
    .then(deps => askFirstWords(FIRST_WORDS, {
      ask: async (q, country) => {
        const { body } = await suggest({ q, engine: true, params: { limit: config.mapshq.params.defaultLimit, ...(country ? { countries: [country] } : {}) } }, deps, { ...suggestConfig(), deadlineMs: WARM_DEADLINE_MS })
        return (body as { debug_searches?: EngineRound[] }).debug_searches?.some(({ searches }) => searches.some(({ kept }) => kept))
      },
      costlyMs: config.mapshq.typesense.costlyMs,
      isOver: () => warmed !== activeRelease()?.id,
    }))
    .then(asked => log.info(`[search] asked for the first words of addresses in ${release}: ${asked} searches in ${Math.round((performance.now() - start) / 1000)} s`))
    .catch((error) => {
      // Asked again by the next probe.
      if (warmed === release) warmed = undefined
      log.warn('[search] could not ask for the first words of addresses', error)
    })
}
