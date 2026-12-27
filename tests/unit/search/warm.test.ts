import { describe, expect, it } from 'bun:test'
import { PROFILE_COUNTRIES } from '../../../app/Search/profiles'
import { askFirstWords, FIRST_WORDS, nextLetters, typedOnTheWay } from '../../../app/Search/warm'

describe('the first words of addresses, asked for ahead (#343)', () => {
  it('names what is typed on the way to a word and those after it, each once', () => {
    expect(typedOnTheWay('rue', ['de la', 'du'])).toEqual(['r', 'ru', 'rue', 'rue d', 'rue de', 'rue de l', 'rue de la', 'rue du'])
    expect(nextLetters('rue', ['de la']).filter(text => text.endsWith(' b'))).toEqual(['rue b', 'rue de la b'])
    expect(typedOnTheWay('west', [])).toEqual(['w', 'we', 'wes', 'west'])
    expect(FIRST_WORDS.every(({ country }) => !country || PROFILE_COUNTRIES.includes(country))).toBe(true)
  })

  it('asks for a slow word with and without a number, leaves a quick one, and rests as long as it worked', async () => {
    let clock = 0
    const asked: string[] = []
    const rests: number[] = []
    const count = await askFirstWords([{ country: 'ES', words: ['via', 'calle'], after: [] }], {
      costlyMs: 50,
      now: () => clock,
      sleep: async (ms) => { rests.push(ms) },
      ask: async (q, country) => {
        asked.push(`${country}:${q}`)
        clock += q.includes('c') ? 300 : 5
        if (q === 'cal') throw new Error('out of time')
      },
    })
    expect(asked.slice(0, 10)).toEqual(['ES:via', 'ES:calle', 'ES:1 c', 'ES:ca', 'ES:1 ca', 'ES:cal', 'ES:1 cal', 'ES:call', 'ES:1 call', 'ES:1 calle'])
    // Then each letter a name may begin with, for the slow word.
    expect(asked.slice(10, 14)).toEqual(['ES:calle a', 'ES:1 calle a', 'ES:calle b', 'ES:1 calle b'])
    expect(asked).toHaveLength(10 + 2 * 26)
    expect(count).toBe(asked.length)
    expect(rests).toEqual([5, ...Array.from({ length: asked.length - 1 }, () => 300)])
  })

  it('asks for a lone letter after a number only', async () => {
    const asked: string[] = []
    await askFirstWords([{ words: ['r'], after: [] }], { costlyMs: 0, sleep: async () => {}, ask: async q => void asked.push(q) })
    expect(new Set(asked)).toEqual(new Set(['1 r']))
  })

  it('stops when another release serves', async () => {
    const asked: string[] = []
    await askFirstWords([{ words: ['rue', 'via'], after: [] }], { costlyMs: 0, sleep: async () => {}, isOver: () => asked.length >= 2, ask: async q => void asked.push(q) })
    expect(asked).toEqual(['rue', '1 r'])
  })
})
