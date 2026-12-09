import type { IdempotentRequest } from '../Support/idempotency'
import { getTraceId, Middleware } from '@stacksjs/router'
import { problemResponse } from '../Support/ApiError'
import { beginIdempotency, releaseIdempotency } from '../Support/idempotency'

/**
 * `Idempotency-Key` middleware for mutating `/v1` POST routes.
 *
 * Runs at priority 2 (after `RequireMapsKey` and `Throttle`, before `MeterUsage`),
 * so replayed requests return their stored response immediately without
 * re-executing the action or double-billing quota.
 */
export default new Middleware({
  name: 'IdempotencyKey',
  priority: 2,

  async handle(request) {
    const req = request as unknown as IdempotentRequest
    if (req.method.toUpperCase() === 'OPTIONS')
      return

    let outcome: Awaited<ReturnType<typeof beginIdempotency>>
    try {
      outcome = await beginIdempotency(req)
    }
    catch (error) {
      throw problemResponse(error, getTraceId())
    }
    if (!outcome)
      return
    if ('replay' in outcome)
      throw outcome.replay

    req._idempotency = outcome.context
    ;(req._afterResponse ??= []).push(() => {
      if (!outcome.context.committed)
        void releaseIdempotency(outcome.context)
    })
  },
})
