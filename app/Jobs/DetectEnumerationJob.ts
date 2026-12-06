import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { scanWindow } from '../Security/abuse'

/**
 * The enumeration scan (#67, app/Security/abuse.ts): scores every active
 * key's last completed window, from app/Scheduler.ts every ten minutes. Safe
 * to run in several places at once: each key and window is recorded once.
 */
export default new Job({
  name: 'DetectEnumerationJob',
  description: 'Score API keys for scraping patterns and throttle or suspend them',
  queue: 'default',
  tries: 1,
  timeout: 240,

  async handle() {
    const results = await scanWindow()
    const acted = results.filter(r => r.acted)
    if (acted.length > 0)
      log.warn(`[job] DetectEnumerationJob: ${acted.map(r => `key ${r.keyId} ${r.action}`).join(', ')}`)
  },
})
