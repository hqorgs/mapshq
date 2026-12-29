import { afterAll, describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workflow = readFileSync(join(import.meta.dir, '../../.github/workflows/deploy.yml'), 'utf8')
const dir = mkdtempSync(join(tmpdir(), 'mapshq-deploy-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** The step as the runner gets it. */
const step = /id: newest[\s\S]*?run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)![1]!.replaceAll(/^ {10}/gm, '')

/** What the step decides, with GitHub and the site standing in for themselves. */
async function decide(given: { main: string[], passed: string[], live: string, sha: string }): Promise<{ code: number, sha?: string }> {
  const answers = {
    runs: JSON.stringify({ workflow_runs: given.passed.map(head_sha => ({ head_sha })) }),
    commits: JSON.stringify(given.main.map(sha => ({ sha }))),
  }
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\ncase "$2" in\n  *event=push*status=success*) echo '${answers.runs}' ;;\n  *commits?sha=main*) echo '${answers.commits}' ;;\n  *) exit 1 ;;\nesac\n`)
  writeFileSync(join(dir, 'curl'), given.live ? `#!/bin/sh\necho '{"release":"${given.live}"}'\n` : '#!/bin/sh\nexit 28\n')
  for (const tool of ['gh', 'curl']) chmodSync(join(dir, tool), 0o755)
  const output = join(dir, 'output')
  writeFileSync(output, '')
  const run = Bun.spawn(['bash', '-e', '-c', step], { env: { PATH: `${dir}:${Bun.env.PATH}`, GITHUB_OUTPUT: output, REPO: 'hqorgs/mapshq', SHA: given.sha }, stdout: 'ignore', stderr: 'ignore' })
  return { code: await run.exited, sha: /^sha=(.+)$/m.exec(readFileSync(output, 'utf8'))?.[1] }
}

describe('the commit a deploy ships (#468)', () => {
  // Newest first, as GitHub lists them.
  const main = ['e5', 'd4', 'c3', 'b2', 'a1']

  it('is one that passed, though main has moved on', async () => {
    expect(await decide({ main, passed: ['b2', 'a1'], live: 'a1', sha: 'b2' })).toEqual({ code: 0, sha: 'b2' })
  })

  it('is the newest that passed, whichever passed last', async () => {
    expect(await decide({ main, passed: ['b2', 'd4', 'a1'], live: 'a1', sha: 'b2' })).toEqual({ code: 0, sha: 'd4' })
  })

  it('is none when that one or a newer one is live', async () => {
    expect(await decide({ main, passed: ['b2', 'd4'], live: 'd4', sha: 'b2' })).toEqual({ code: 0, sha: undefined })
    expect(await decide({ main, passed: ['b2'], live: 'c3', sha: 'b2' })).toEqual({ code: 0, sha: undefined })
  })

  it('counts the commit it runs for before GitHub lists it', async () => {
    expect(await decide({ main, passed: ['a1'], live: 'a1', sha: 'c3' })).toEqual({ code: 0, sha: 'c3' })
  })

  it('is shipped to a site that does not answer, or runs a commit that is not on main', async () => {
    expect(await decide({ main, passed: ['c3'], live: '', sha: 'c3' })).toEqual({ code: 0, sha: 'c3' })
    expect(await decide({ main, passed: ['c3'], live: 'f9', sha: 'c3' })).toEqual({ code: 0, sha: 'c3' })
  })

  it('is never one that is not on main', async () => {
    expect((await decide({ main, passed: ['f9'], live: 'a1', sha: 'f9' })).sha).toBeUndefined()
  })

  it('is what the deploy checks out, rolls back and waits for', () => {
    expect(workflow).toContain('ref: ${{ needs.current.outputs.sha || github.ref }}')
    expect(workflow.match(/TARGET_SHA: .*/g)).toEqual(Array.from({ length: 2 }, () => 'TARGET_SHA: ${{ needs.current.outputs.sha || github.sha }}'))
    // A fork's branch called `main` starts the workflow too.
    expect(workflow).toMatch(/current:\n {4}if: >-\n(?: {6}.*\n)*? {6}github\.event\.workflow_run\.head_repository\.full_name == github\.repository\n/)
  })
})
