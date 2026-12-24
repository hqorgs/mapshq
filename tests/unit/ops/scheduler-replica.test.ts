import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { config } from '@stacksjs/config'
import { schedule } from '@stacksjs/scheduler'
import registerSchedule from '../../../app/Scheduler'

/**
 * A regional replica (#99) reaches the primary's database over its private
 * link (ADR 0002), so it runs only what concerns its own box; the jobs that
 * work on accounts, billing and data, and the database backups, run once, on
 * the primary.
 */

/** Any chain of schedule methods, answered by itself. */
const chain: any = new Proxy(() => chain, { get: () => () => chain })
const replica = config.mapshq.replica as { role: string }
const role = replica.role

function scheduled(as: 'primary' | 'replica'): { jobs: string[], commands: string[] } {
  replica.role = as
  const jobs: string[] = []
  const commands: string[] = []
  const job = spyOn(schedule, 'job').mockImplementation(((name: string) => { jobs.push(name); return chain }) as never)
  const command = spyOn(schedule, 'command').mockImplementation(((cmd: string) => { commands.push(cmd); return chain }) as never)
  try {
    registerSchedule()
  }
  finally {
    job.mockRestore()
    command.mockRestore()
  }
  return { jobs, commands }
}

describe('what a replica schedules (#99)', () => {
  afterEach(() => {
    replica.role = role
  })

  it('runs only the jobs about its own box on a replica, and everything on the primary', () => {
    const own = ['RefreshIpDatabaseJob', 'PruneEngineReleasesJob', 'CheckTypesenseMemoryJob', 'CheckSiteMemoryJob', 'CheckHostResourcesJob']
    const onReplica = scheduled('replica')
    expect(onReplica.jobs).toEqual(own)
    expect(onReplica.commands).toEqual([])

    const onPrimary = scheduled('primary')
    expect(onPrimary.jobs).toEqual(expect.arrayContaining([...own, 'SendUsageNoticesJob', 'ReportOverageJob', 'ReconcileSubscriptionsJob', 'ReapBuilderJob']))
    expect(onPrimary.jobs.length).toBeGreaterThan(own.length + 15)
    expect(onPrimary.commands.some(c => c.includes('db:backup'))).toBe(true)
  })
})
