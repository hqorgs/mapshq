import { afterEach, describe, expect, it } from 'bun:test'
import { Exceptions } from '@stacksjs/error-handling'
import registerExceptions, { renderV1Exception } from '../../../app/Exceptions'

afterEach(() => {
  Exceptions.reset()
})

describe('/v1 router refusal renderer (app/Exceptions.ts, #66)', () => {
  it('renders 404, 405 (with Allow) and 413 on /v1/* as application/problem+json', async () => {
    const req404 = new Request('https://api.mapshq.org/v1/does-not-exist')
    const err404 = Object.assign(new Error('Not Found'), { status: 404, requestId: 'req-404' })
    const res404 = renderV1Exception(err404, req404)
    expect(res404?.status).toBe(404)
    expect(res404?.headers.get('content-type')).toBe('application/problem+json')
    expect(await res404?.json()).toMatchObject({
      type: 'https://mapshq.org/errors/not_found',
      status: 404,
      code: 'not_found',
      request_id: 'req-404',
    })

    const req405 = new Request('https://api.mapshq.org/v1/suggest', { method: 'POST' })
    const err405 = Object.assign(new Error('Method Not Allowed'), {
      status: 405,
      allowed: ['GET', 'HEAD'],
      requestId: 'req-405',
    })
    const res405 = renderV1Exception(err405, req405)
    expect(res405?.status).toBe(405)
    expect(res405?.headers.get('content-type')).toBe('application/problem+json')
    expect(res405?.headers.get('allow')).toBe('GET, HEAD')
    expect(await res405?.json()).toMatchObject({
      type: 'https://mapshq.org/errors/method_not_allowed',
      status: 405,
      code: 'method_not_allowed',
      request_id: 'req-405',
    })

    const req413 = new Request('https://api.mapshq.org/v1/verify', { method: 'POST' })
    const err413 = Object.assign(new Error('Payload Too Large'), { status: 413, requestId: 'req-413' })
    const res413 = renderV1Exception(err413, req413)
    expect(res413?.status).toBe(413)
    expect(res413?.headers.get('content-type')).toBe('application/problem+json')
    expect(await res413?.json()).toMatchObject({
      type: 'https://mapshq.org/errors/payload_too_large',
      status: 413,
      code: 'payload_too_large',
      request_id: 'req-413',
    })
  })

  it('ignores non-/v1 paths and registers cleanly onto Exceptions', async () => {
    const res = renderV1Exception(
      Object.assign(new Error('Not Found'), { status: 404 }),
      new Request('https://mapshq.org/nope'),
    )
    expect(res).toBeUndefined()

    registerExceptions(Exceptions)
    const rendered = await Exceptions.render(
      Object.assign(new Error('Payload Too Large'), { status: 413 }),
      new Request('https://api.mapshq.org/v1/batch', { method: 'POST' }),
    )
    expect(rendered?.status).toBe(413)
    expect(rendered?.headers.get('content-type')).toBe('application/problem+json')
  })
})
