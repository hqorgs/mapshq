import { Job } from '@stacksjs/queue'
import { checkSiteMemory } from '../Support/siteMemory'

/** The website's and the API's memory against their `memoryHigh` (#96), alerting on a change. */
export default new Job({
  name: 'CheckSiteMemoryJob',
  description: 'Check the memory the website and the API need against their systemd limits and alert on a change (#96)',
  queue: 'default',
  tries: 1,
  timeout: 30,

  async handle() {
    return await checkSiteMemory()
  },
})
