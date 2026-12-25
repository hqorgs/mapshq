import type { SearchEngineDriver } from '@stacksjs/types'
import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { streetIndex } from '../../../app/Search/engine'
import { MemoryStreetIndex } from '../../../app/Search/MemoryStreetIndex'
import { writePointer } from '../../../app/Search/release'
import { suggest } from '../../../app/Search/suggest'
import { collectionName } from '../../../app/Search/TypesenseStreetIndex'
import { sampleDocuments } from '../../fixtures/sample'

const saved = { engine: config.mapshq.engine, pointer: config.mapshq.release.pointer, followMs: config.mapshq.release.followMs }
const dir = mkdtempSync(join(tmpdir(), 'mapshq-engine-start-'))
afterEach(() => {
  config.mapshq.engine = saved.engine
  Object.assign(config.mapshq.release, { pointer: saved.pointer, followMs: saved.followMs })
  rmSync(dir, { recursive: true, force: true })
})

describe('a process that starts while the engine does (ADR 0004)', () => {
  it('searches the index on disk until the engine is there, and then the engine', async () => {
    config.mapshq.engine = 'typesense'
    Object.assign(config.mapshq.release, { pointer: join(dir, 'current.json'), followMs: 0 })
    writePointer('r1', dir)

    let state: 'refused' | 'loading' | 'ready' = 'refused'
    let searched = 0
    const answer = async <T>(value: T): Promise<T> => {
      if (state === 'refused') throw new Error('Unable to connect. Is the computer able to access the url? (ECONNREFUSED)')
      if (state === 'loading') throw Object.assign(new Error('[search/typesense] failed (503): Not Ready or Lagging'), { status: 503 })
      return value
    }
    const driver = {
      getIndex: () => answer({}),
      metrics: () => answer({ indexes: [{ name: collectionName('r1'), documents: 1 }] }),
      multiSearch: async (searches: unknown[]) => {
        const results = await answer(searches.map(() => ({ hits: [] })))
        searched++
        return { results }
      },
    } as unknown as SearchEngineDriver
    // A circuit left open by the failures would hide whether the engine is asked again.
    Object.assign(streetIndex(), { driver, active: null, consecutiveFailures: 0, circuitOpenUntil: 0 })

    // A module instance of its own: what a process that has just started knows.
    const runtime = await import(`../../../app/Search/runtime?${Date.now()}`) as typeof import('../../../app/Search/runtime')
    const onDisk = new MemoryStreetIndex()
    await onDisk.createRelease('r1')
    await onDisk.import('r1', sampleDocuments())
    await onDisk.activate('r1')
    runtime.setDegradedPrefixIndex(onDisk)

    const ask = async () => {
      Object.assign(streetIndex(), { consecutiveFailures: 0, circuitOpenUntil: 0 })
      // What `suggestDeps` does before a search, without the credits in the database.
      await runtime.followPointer()
      await runtime.ensureTier1()
      const deps = { index: streetIndex(), degradedIndex: runtime.degradedPrefixIndex()!, store: null, attribution: () => '' }
      const { body, degraded } = await suggest({ q: 'pennsylvania', params: { limit: 5 } as never }, deps, runtime.suggestConfig())
      return [body.results.length > 0, degraded]
    }
    const warned = spyOn(log, 'warn')
    const failed = spyOn(log, 'error')
    expect(await ask()).toEqual([true, true])
    state = 'loading'
    expect(await ask()).toEqual([true, true])
    expect(searched).toBe(0)
    // One line for the outage, not one for each request, and none that calls the release missing.
    expect(warned.mock.calls.filter(([m]) => String(m).includes('the engine is not serving'))).toHaveLength(1)
    expect(failed).not.toHaveBeenCalled()
    warned.mockRestore()
    failed.mockRestore()
    state = 'ready'
    expect((await ask())[1]).toBe(false)
    expect(searched).toBeGreaterThan(0)
  })
})
