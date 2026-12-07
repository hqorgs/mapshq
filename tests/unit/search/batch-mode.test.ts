import { describe, expect, it } from 'bun:test'
import { batchCompleted, batchFailed } from '../../../app/Notifications/BatchEnded'
import { assertVerifiableRows, batchModeOf, parseBatchMode, presentBatchJob } from '../../../app/Search/batch'
import { ApiError } from '../../../app/Support/ApiError'

/** A batch job's mode (#142): `search` geocodes each row, `verify` checks a structured address. */
describe('batch mode (#142)', () => {
  it('defaults to search and takes only search or verify', () => {
    for (const absent of [undefined, null, ''])
      expect(parseBatchMode(absent)).toBe('search')
    expect(parseBatchMode('search')).toBe('search')
    expect(parseBatchMode('verify')).toBe('verify')
    for (const bad of ['Verify', 'reverse', 1, true, {}]) {
      try {
        parseBatchMode(bad)
        throw new Error(`accepted ${JSON.stringify(bad)}`)
      }
      catch (error) {
        expect(error).toBeInstanceOf(ApiError)
        expect((error as ApiError).code).toBe('invalid_parameter')
        expect((error as ApiError).param).toBe('mode')
      }
    }
  })

  it('reads a job stored before modes existed as a search', () => {
    expect(batchModeOf({ mode: null })).toBe('search')
    expect(batchModeOf({ mode: 'verify' })).toBe('verify')
    expect(presentBatchJob({ public_id: 'batch_x', mode: null, status: 'queued', rows: 2, processed: 0 })).toMatchObject({ id: 'batch_x', mode: 'search' })
  })

  it('needs line, city and postalCode on every row to verify, naming the first row that lacks one', () => {
    expect(() => assertVerifiableRows([{ line: '1 A St', city: 'B', postalCode: '1' }])).not.toThrow()
    try {
      assertVerifiableRows([{ line: '1 A St', city: 'B', postalCode: '1' }, { q: '1 A St, B' }, { line: '2 A St' }])
      throw new Error('accepted a free-form row')
    }
    catch (error) {
      expect((error as ApiError).code).toBe('unprocessable')
      expect((error as ApiError).message).toContain('rows[1] needs line, city, postalCode')
    }
  })

  it('words the email for what the job did', () => {
    const facts = { id: 'batch_x', project: 'Shop', rows: 10, processed: 10 }
    expect(batchCompleted({ ...facts, mode: 'search', matched: 7 }).subject).toBe('Batch batch_x finished: 7 of 10 rows matched')
    const verified = batchCompleted({ ...facts, mode: 'verify', matched: 7 })
    expect(verified.subject).toBe('Batch batch_x finished: 7 of 10 rows verified')
    expect(verified.body).toContain('7 of its 10 addresses were verified')
    expect(batchFailed({ ...facts, mode: 'verify', processed: 4, refundedRows: 6 }).body).toContain('The batch verification job batch_x')
  })
})
