import { Job } from '@stacksjs/queue'
import { checkTypesenseMemory } from '../Support/typesenseMemory'

/**
 * Typesense memory as systemd enforces it (#96): index memory against the
 * unit's `memoryHigh`, and time stalled on memory, alerting on a change.
 */
export default new Job({
  name: 'CheckTypesenseMemoryJob',
  description: 'Check Typesense index memory and memory stalls against its systemd limits and alert on a change (#96)',
  queue: 'default',
  tries: 1,
  timeout: 30,

  async handle(payload?: { limitBytes?: number, warnRatio?: number, criticalRatio?: number, stallWarnPercent?: number, stallCriticalPercent?: number }) {
    return await checkTypesenseMemory(payload ?? {})
  },
})
