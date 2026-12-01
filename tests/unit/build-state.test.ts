import { describe, expect, it } from 'bun:test'
import { BUILD_STATUSES, canTransition, InvalidBuildTransition, transition, TRANSITIONS } from '../../app/Data/BuildState'

describe('index build lifecycle', () => {
  it('walks the pipeline in order', () => {
    const order = ['queued', 'staging', 'normalizing', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded', 'published'] as const
    for (let i = 0; i < order.length - 1; i++) expect(transition(order[i], order[i + 1])).toBe(order[i + 1])
  })

  it('refuses to skip steps or go backwards', () => {
    expect(canTransition('queued', 'published')).toBe(false)
    expect(canTransition('gating', 'staging')).toBe(false)
    expect(() => transition('staging', 'uploaded')).toThrow(InvalidBuildTransition)
  })

  it('lets any running step fail, and a failed build resume', () => {
    for (const s of ['staging', 'normalizing', 'gating', 'uploaded'] as const) expect(canTransition(s, 'failed')).toBe(true)
    expect(canTransition('failed', 'conflating')).toBe(true)
    expect(canTransition('failed', 'published')).toBe(false)
  })

  it('only rolls back a published build, and rolled_back is terminal', () => {
    expect(canTransition('published', 'rolled_back')).toBe(true)
    expect(canTransition('uploaded', 'rolled_back')).toBe(false)
    expect(TRANSITIONS.rolled_back).toEqual([])
  })

  it('defines every status', () => {
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...BUILD_STATUSES].sort())
  })
})
