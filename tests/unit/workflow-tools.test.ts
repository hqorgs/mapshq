import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const workflows = join(import.meta.dir, '../../.github/workflows')

/**
 * CI's tools come from deps.yaml through Pantry, as they do on a developer's
 * machine and the server. A second installer could bring another version.
 */
describe('the tools the workflows run', () => {
  for (const file of readdirSync(workflows).filter(name => name.endsWith('.yml'))) {
    test(`${file} installs them through Pantry`, () => {
      const jobs = readFileSync(join(workflows, file), 'utf8').split(/^(?= {2}[\w-]+:\n)/m)
      for (const job of jobs) {
        expect(job).not.toContain('oven-sh/setup-bun')
        if (/^ +(?:- )?run: bunx? |^ +bunx? |\.\/buddy /m.test(job))
          expect(job).toContain('pantry-pm/pantry/packages/action@')
      }
    })
  }
})
