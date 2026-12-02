import { afterEach, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { createStreetIndex, EngineUnavailableError, streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'

const original = config.mapshq.engine

afterEach(() => {
  config.mapshq.engine = original
})

describe('Tier 1 engine selection (#14)', () => {
  it('builds the memory adapter', () => {
    expect(createStreetIndex('memory')).toBeInstanceOf(MemoryStreetIndex)
  })

  it('follows config.mapshq.engine with no code change, once per engine', () => {
    config.mapshq.engine = 'memory'
    const first = streetIndex()
    expect(first.engine).toBe('memory')
    expect(streetIndex()).toBe(first)
  })

  it('refuses an engine whose adapter has not landed, naming why', () => {
    expect(() => createStreetIndex('typesense')).toThrow(EngineUnavailableError)
    expect(() => createStreetIndex('typesense')).toThrow(/#46/)
    expect(() => createStreetIndex('elastic')).toThrow(/MAPS_ENGINE must be/)
  })
})
