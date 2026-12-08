import { describe, expect, it } from 'bun:test'
import { resolveDefaultMailDriver } from '@stacksjs/email'
import emailConfig from '../../config/email'
import mapshq from '../../config/mapshq'

/**
 * Mail through CommsHQ (#104): production and staging send with the key
 * `buddy hq:connect commshq` wrote, and fail loudly without one; local
 * development keeps the mailer its `.env` names; test runs capture.
 */

describe('mail configuration (#104)', () => {
  const configured = emailConfig.default

  it('sends through CommsHQ in production and staging', () => {
    for (const environment of ['production', 'staging'])
      expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: 'ck_test', environment })).toBe('commshq')
  })

  it('still names CommsHQ without a key, so a missing key fails the send instead of hiding it', () => {
    expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: undefined, environment: 'production' })).toBe('commshq')
  })

  it('keeps the local mailer from .env and captures in tests', () => {
    expect(resolveDefaultMailDriver({ configured: 'smtp', explicit: true, commshqKey: undefined, environment: 'local' })).toBe('smtp')
    expect(resolveDefaultMailDriver({ configured, explicit: false, commshqKey: 'ck_test', environment: 'test' })).toBe('capture')
  })

  it('sends from a no-reply address on mapshq.org and points people at support there', () => {
    expect(emailConfig.from.name).toBe('MapsHQ')
    expect(emailConfig.from.address).toMatch(/@mapshq\.(org|localhost)$/)
    expect(mapshq.support.email).toBe('support@mapshq.org')
  })
})
