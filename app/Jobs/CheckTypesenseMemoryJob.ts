import { Job } from '@stacksjs/queue'
import { checkTypesenseMemory } from '../Support/typesenseMemory'

/**
 * Periodic Typesense resident memory budget check (#96): alerts before the
 * process reaches the systemd `memoryHigh` ceiling set in `config/cloud.ts`.
 */
export default new Job({
  name: 'CheckTypesenseMemoryJob',
  description: 'Check Typesense resident memory against the ADR 0001 budget and alert on breach (#96)',
  queue: 'default',
  tries: 1,
  timeout: 30,

  async handle(payload?: { budgetBytes?: number, warnRatio?: number, criticalRatio?: number }) {
    return await checkTypesenseMemory(payload ?? {})
  },
})
