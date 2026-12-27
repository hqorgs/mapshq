import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, '../../scripts/index-build.sh')
const SHA = 'c926625c0ffee0000000000000000000000000aa'

describe('the build script on the rented machine (#369)', () => {
  let work = ''
  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), 'mapshq-build-script-'))
    mkdirSync(join(work, 'bin'))
    const command = (name: string, body: string): void => {
      writeFileSync(join(work, 'bin', name), `#!/usr/bin/env bash\n${body}\n`)
      chmodSync(join(work, 'bin', name), 0o755)
    }
    command('apt-get', 'exit 0')
    // A checkout whose own script only says that it runs, and which commit it builds.
    command('git', `case "$1" in
  clone) mkdir -p "$4/scripts"; echo 'echo "own script of $MAPS_BUILDER_COMMIT in $(pwd)"' > "$4/scripts/index-build.sh" ;;
  rev-parse) echo ${SHA} ;;
esac`)
  })
  afterAll(() => rmSync(work, { recursive: true, force: true }))

  it('hands over to the script of the commit it builds', async () => {
    const run = Bun.spawn(['bash', SCRIPT], { env: { PATH: `${join(work, 'bin')}:${process.env.PATH}`, WORKDIR: work, MAPS_BUILDER_COMMIT: SHA }, stdout: 'pipe', stderr: 'pipe' })
    const [out, code] = [await new Response(run.stdout).text(), await run.exited]
    expect(code).toBe(0)
    expect(out).toContain(`own script of ${SHA}`)
    expect(out).not.toContain('toolchain')
  })
})
