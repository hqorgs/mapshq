import { describe, expect, it } from 'bun:test'
import { again, answered, TryAgain } from '../../app/Data/again'

const dropped = (): Error => Object.assign(new TypeError('The socket connection was closed unexpectedly'), { code: 'ECONNRESET' })

describe('downloads that survive a dropped connection', () => {
  async function run(errors: Error[], tries?: number): Promise<{ asked: number, result: string }> {
    let asked = 0
    const result = await again(async () => {
      const error = errors[asked++]
      if (error)
        throw error
      return 'file'
    }, { pauseMs: 1, tries }).catch((error: Error) => error.message)
    return { asked, result }
  }

  it('asks again after a broken connection, a busy server or a cut-off file', async () => {
    expect(await run([dropped(), answered(503, 'busy'), new TryAgain('received 3 of 9 bytes')])).toEqual({ asked: 4, result: 'file' })
  })

  it('takes a refusal as the answer', async () => {
    for (const status of [403, 404, 500])
      expect(await run([answered(status, `answered ${status}`)])).toEqual({ asked: 1, result: `answered ${status}` })
  })

  it('gives up after its tries with the last error', async () => {
    expect(await run([dropped(), dropped(), answered(429, 'too many')], 3)).toEqual({ asked: 3, result: 'too many' })
  })

  it('notices a server that really hangs up', async () => {
    let asked = 0
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(socket) {
      asked++
      if (asked > 1)
        socket.write('HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfile')
      socket.end()
    } } })
    try {
      expect(await again(async () => await (await fetch(`http://127.0.0.1:${server.port}/`, { keepalive: false })).text(), { pauseMs: 1 })).toBe('file')
      expect(asked).toBeGreaterThan(1)
    }
    finally {
      server.stop(true)
    }
  })
})
