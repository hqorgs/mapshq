import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { evaluateSlo } from '../Slo/slo'

/**
 * Every five minutes, from app/Scheduler.ts (#111): probe the API's
 * readiness, record the window, compute the error-budget burn rates and
 * suggest latency, and mail the ops address when an alert starts or stops
 * (app/Slo/slo.ts, docs/operations/slo.md).
 */
export default new Job({
  name: 'EvaluateSloJob',
  description: 'Evaluate the availability and latency objectives and mail burn-rate alerts',
  queue: 'default',
  tries: 1,
  timeout: 120,

  async handle() {
    const result = await evaluateSlo()
    if (result.firing.length)
      log.info(`[job] EvaluateSloJob: firing ${result.firing.map(a => a.name).join(', ')}`)
    return { windowStart: result.windowStart, ready: result.readiness.ready, firing: result.firing.map(a => a.name), raised: result.raised.length, resolved: result.resolved.length }
  },
})
