import { afterEach, describe, expect, it } from 'bun:test'

const saved = process.env.QUEUE_DRIVER
afterEach(() => {
  if (saved === undefined)
    delete process.env.QUEUE_DRIVER
  else
    process.env.QUEUE_DRIVER = saved
})

/** config/queue.ts as a process with this driver evaluates it. */
async function batchStore(driver: string): Promise<string> {
  process.env.QUEUE_DRIVER = driver
  return (await import(`../../config/queue.ts?driver=${driver}` as string)).default.batching.driver
}

describe('queue configuration', () => {
  it('tracks batches where the jobs run, so only a Redis queue needs Redis', async () => {
    expect(await batchStore('sync')).toBe('database')
    expect(await batchStore('database')).toBe('database')
    expect(await batchStore('redis')).toBe('redis')
  })
})
