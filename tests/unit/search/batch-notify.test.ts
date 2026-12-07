import { describe, expect, it } from 'bun:test'
import { batchExpiresAt, batchNotifyOf, parseBatchNotify } from '../../../app/Search/batch'

/** The pure parts of a batch job's `notify` (#143): reading it from a submit and back from a stored row. */
describe('batch notify', () => {
  const on = { email: true, webhook: true }
  const off = { email: false, webhook: false }

  it('takes the project defaults when a submit names nothing, and overrides only what it names', () => {
    expect(parseBatchNotify(undefined, on)).toEqual(on)
    expect(parseBatchNotify(null, off)).toEqual(off)
    expect(parseBatchNotify({}, off)).toEqual(off)
    expect(parseBatchNotify({ webhook: true }, off)).toEqual({ email: false, webhook: true })
    expect(parseBatchNotify({ email: false }, on)).toEqual({ email: false, webhook: true })
    expect(parseBatchNotify({ email: true, webhook: false }, off)).toEqual({ email: true, webhook: false })
  })

  it('refuses anything that is not an object of booleans for email and webhook', () => {
    const refusal = (raw: unknown): { code?: string, param?: string } => {
      try {
        parseBatchNotify(raw, on)
      }
      catch (error) {
        const e = error as { code?: string, param?: string }
        return { code: e.code, param: e.param }
      }
      throw new Error(`accepted ${JSON.stringify(raw)}`)
    }
    for (const raw of ['yes', true, 1, [true], [{ email: false }]])
      expect(refusal(raw)).toEqual({ code: 'invalid_parameter', param: 'notify' })
    expect(refusal({ sms: true })).toEqual({ code: 'invalid_parameter', param: 'notify' })
    expect(refusal({ email: 'false' })).toEqual({ code: 'invalid_parameter', param: 'notify.email' })
    expect(refusal({ webhook: 0 })).toEqual({ code: 'invalid_parameter', param: 'notify.webhook' })
  })

  it('reads stored flags back with unset meaning on, as rows from before #143 have them', () => {
    expect(batchNotifyOf({ notify_email: null, notify_webhook: undefined } as never)).toEqual(on)
    expect(batchNotifyOf({ notify_email: 0, notify_webhook: 1 } as never)).toEqual({ email: false, webhook: true })
    expect(batchNotifyOf({ notify_email: false, notify_webhook: true } as never)).toEqual({ email: false, webhook: true })
  })

  it('expires the results file the retention period after the job was created', () => {
    expect(batchExpiresAt('2026-12-01T10:00:00.000Z')).toBe('2026-12-08T10:00:00.000Z')
  })
})
