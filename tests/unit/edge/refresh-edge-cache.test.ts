import { afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'

/**
 * A release switch moves the API edge cache to the new release (#41, #62):
 * the key store the edge reads is republished, and the previous release's
 * answers are purged from Cloudflare by their cache tag.
 */

const purges: Array<{ tags?: string[] }> = []
let purgeAnswer: { ok: boolean, provider: string, results: Array<{ ok: boolean, error?: string }> } | Error = { ok: true, provider: 'cloudflare', results: [{ ok: true }] }
let keyPublishes = 0

// Spied on, not replaced: other test files share these modules.
const cloud = await import('@stacksjs/cloud')
const queue = await import('../../../app/Edge/queue')
const purgeSpy = spyOn(cloud, 'purgeCdn').mockImplementation((async (options: { tags?: string[] }) => {
  purges.push(options)
  if (purgeAnswer instanceof Error)
    throw purgeAnswer
  return purgeAnswer
}) as never)
const publishSpy = spyOn(queue, 'queueEdgeKeyPublish').mockImplementation(async () => {
  keyPublishes++
})

afterAll(() => {
  purgeSpy.mockRestore()
  publishSpy.mockRestore()
})

const { default: listener } = await import('../../../app/Listeners/Edge/RefreshEdgeCache')
const activated = (previous: string | null) => ({ release: '2026-12-01', previous, dir: '/srv/releases/2026-12-01', activatedAt: '2026-12-20T10:00:00.000Z' })

describe('edge cache on a release switch (#41, #62)', () => {
  beforeEach(() => {
    purges.length = 0
    keyPublishes = 0
    purgeAnswer = { ok: true, provider: 'cloudflare', results: [{ ok: true }] }
  })

  it('listens for the release switch', () => {
    expect(listener.listensTo).toBe('release:activated')
  })

  it('republishes the key store and purges the previous release by its cache tag', async () => {
    await listener.handle(activated('2026-11-01') as never)
    expect(keyPublishes).toBe(1)
    expect(purges).toEqual([{ tags: ['mapshq-release-2026-11-01'] }])
  })

  it('purges nothing on the first release, which replaced none', async () => {
    await listener.handle(activated(null) as never)
    expect(keyPublishes).toBe(1)
    expect(purges).toEqual([])
  })

  it('takes a failed purge in its stride: the old answers are no longer looked up', async () => {
    purgeAnswer = { ok: false, provider: 'cloudflare', results: [{ ok: false, error: 'rate limited' }] }
    await listener.handle(activated('2026-11-01') as never)
    purgeAnswer = new Error('network down')
    await expect(listener.handle(activated('2026-11-01') as never)).resolves.toBeUndefined()
    expect(purges).toHaveLength(2)
  })
})
