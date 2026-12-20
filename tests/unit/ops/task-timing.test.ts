import type { LogRecord } from '@stacksjs/types'
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerTransport } from '@stacksjs/logging'
import { timedTask } from '../../../app/Ops/taskTiming'

/**
 * The backups and the restore test log how long they ran (#102), beside the
 * index builds and release swaps, so the incident log has every long task.
 */

const records: LogRecord[] = []
const detach = registerTransport({ name: 'task-timing-test', level: 'info', log: record => records.push(record) })

// The line is written through the logger's async pipeline; give it a moment.
const lines = async (): Promise<string[]> => {
  await Bun.sleep(20)
  return records.map(record => String(record.args[0])).filter(line => line.startsWith('[scheduler]'))
}

afterEach(() => {
  records.length = 0
})

afterAll(() => detach())

describe('timed scheduled tasks (#102)', () => {
  it('logs the task and how long it ran once it succeeds', async () => {
    let clock = 1000
    const run = timedTask('Daily database backup', () => clock)
    run.before()
    clock += 83_400
    run.onSuccess()
    expect(await lines()).toEqual(['[scheduler] Daily database backup finished in 83.4 s'])
  })

  it('still says the task finished when it never saw the start', async () => {
    timedTask('Weekly database backup', () => 0).onSuccess()
    expect(await lines()).toEqual(['[scheduler] Weekly database backup finished'])
  })

  it('times both backups and the restore test in the schedule', () => {
    const scheduler = readFileSync(join(import.meta.dir, '../../../app/Scheduler.ts'), 'utf8')
    for (const task of ['Daily database backup', 'Weekly database backup', 'Database restore test'])
      expect(scheduler).toContain(`timedTask('${task}')`)
    expect(scheduler.match(/\.before\(\w+Run\.before\)\.onSuccess\(\w+Run\.onSuccess\)/g)).toHaveLength(3)
  })
})
