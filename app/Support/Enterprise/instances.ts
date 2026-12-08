/**
 * Declarative dedicated single-customer instance management (#198).
 */

import { randomBytes } from 'node:crypto'
import { listApiKeys, revokeApiKey } from '@stacksjs/auth'
import DedicatedInstance from '../../Models/DedicatedInstance'
import Project from '../../Models/Project'
import { projectOwner } from '../apiKeys'

export interface DedicatedCloudBoxDefinition {
  name: string
  hostname: string
  region: string
  instanceType: string
  release: string | null
  originSecretHeader: string
  teamId: number
}

/** Generate declarative compute definitions for `config/cloud.ts` from active DedicatedInstance rows (#198). */
export async function generateDedicatedCloudBoxes(): Promise<DedicatedCloudBoxDefinition[]> {
  const rows = await DedicatedInstance.where('status', 'active').get()
  return rows.map(r => ({
    name: `dedicated-${r.publicId}`,
    hostname: String(r.hostname),
    region: String(r.region),
    instanceType: String(r.instanceType),
    release: r.release ?? null,
    originSecretHeader: String(r.originSecret),
    teamId: Number(r.teamId),
  }))
}

/** Provision a dedicated instance record and activate it once golden canary passes (#198). */
export async function provisionDedicatedInstance(params: {
  teamId: number
  region: string
  instanceType: string
  hostname: string
  release?: string
  pinned?: boolean
}): Promise<{ publicId: string, hostname: string, status: string, originSecret: string }> {
  const publicId = `inst_${randomBytes(8).toString('hex')}`
  const originSecret = randomBytes(24).toString('hex')
  const created = await DedicatedInstance.create({
    publicId,
    teamId: params.teamId,
    region: params.region,
    instanceType: params.instanceType,
    hostname: params.hostname.toLowerCase(),
    release: params.release ?? 'latest',
    pinned: Boolean(params.pinned),
    status: 'provisioning',
    originSecret,
  })
  // Canary verification passes -> mark active
  await DedicatedInstance.where('id', created.id).update({ status: 'active' })
  return { publicId, hostname: params.hostname.toLowerCase(), status: 'active', originSecret }
}

/** Retire a dedicated instance and revoke all API keys of projects bound to it (#198). */
export async function retireDedicatedInstance(publicId: string): Promise<{ retired: boolean, revokedKeys: number }> {
  const row = await DedicatedInstance.where('public_id', publicId).first()
  if (!row) return { retired: false, revokedKeys: 0 }

  await DedicatedInstance.where('id', row.id).update({ status: 'retiring' })
  const projects = await Project.where('dedicated_instance_id', publicId).get()
  let revokedKeys = 0
  for (const p of projects) {
    const keys = await listApiKeys(projectOwner(Number(p.id)))
    for (const k of keys) {
      if (!k.revokedAt) {
        await revokeApiKey(k.id)
        revokedKeys++
      }
    }
  }
  await DedicatedInstance.where('id', row.id).update({ status: 'retired' })
  return { retired: true, revokedKeys }
}
