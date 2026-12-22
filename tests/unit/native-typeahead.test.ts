import { describe, expect, it } from 'bun:test'
import { billingSession, typeahead } from '../../resources/functions/native/geocoding'

function setup(delay = 5) {
  const pending: Array<{ text: string, signal: AbortSignal, resolve: (v: string) => void, reject: (e: Error) => void }> = []
  const log: string[] = []
  let busy = false
  const search = typeahead<string>({
    delay,
    ask: (text, signal) => new Promise((resolve, reject) => pending.push({ text, signal, resolve, reject })),
    busy: (b) => { busy = b },
    answer: a => log.push(`answer:${a}`),
    fail: e => log.push(`fail:${(e as Error).message}`),
  })
  return { search, pending, log, busy: () => busy }
}

describe('native typeahead (#135)', () => {
  it('asks once typing pauses, not per keystroke', async () => {
    const { search, pending } = setup(10)
    search.type('a')
    search.type('ab')
    search.type('abc')
    await Bun.sleep(30)
    expect(pending.map(p => p.text)).toEqual(['abc'])
  })

  it('aborts the older request, and ignores its answer or failure when it arrives anyway', async () => {
    const { search, pending, log, busy } = setup()
    const first = search.run('old')
    const second = search.run('new')
    expect(pending[0]!.signal.aborted).toBe(true)
    pending[1]!.resolve('new')
    await second
    pending[0]!.resolve('old')
    await first
    expect(log).toEqual(['answer:new'])

    const third = search.run('third')
    search.cancel()
    pending[2]!.reject(new Error('aborted'))
    await third
    expect(log).toEqual(['answer:new'])
    expect(busy()).toBe(false)
  })

  it('clears on empty text without asking, and reports a real failure', async () => {
    const { search, pending, log, busy } = setup()
    await search.run('   ')
    expect(pending).toHaveLength(0)
    const run = search.run('x')
    expect(busy()).toBe(true)
    pending[0]!.reject(new Error('down'))
    await run
    expect(log).toEqual(['answer:null', 'fail:down'])
    expect(busy()).toBe(false)
  })

  it('keeps one UUID v4 per billing session, however many requests start at once', async () => {
    const billing = billingSession()
    const [a, b] = await Promise.all([billing.token(), billing.token()])
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    billing.end()
    expect(await billing.token()).not.toBe(a)
  })
})
