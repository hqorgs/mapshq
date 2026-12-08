import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { provisionDedicatedInstance } from '../Support/Enterprise/instances'

export interface ProvisionInstancePayload {
  teamId: number
  region: string
  instanceType: string
  hostname: string
  release?: string
  pinned?: boolean
}

export default new Job({
  name: 'ProvisionInstanceJob',
  description: 'Provision a dedicated single-customer MapsHQ instance (#198)',
  queue: 'default',
  tries: 1,
  async handle(payload: ProvisionInstancePayload) {
    const res = await provisionDedicatedInstance(payload)
    log.info(`[dedicated] provisioned ${res.publicId} at ${res.hostname}`)
    return res
  },
})
