import { describe, expect, it } from 'bun:test'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')

/** `filesystems.s3` as a process with these variables reads it. */
function s3With(env: Record<string, string>): { bucket: string, region: string } {
  const { AWS_REGION: _region, AWS_S3_BUCKET: _bucket, ...inherited } = process.env
  const run = Bun.spawnSync({
    cmd: [process.execPath, '-e', 'const { s3 } = (await import("./config/filesystems.ts")).default; console.log("S3 " + JSON.stringify({ bucket: s3.bucket, region: s3.region }))'],
    cwd: ROOT,
    env: { ...inherited, ...env },
  })
  const line = run.stdout.toString().split('\n').find(text => text.startsWith('S3 '))
  if (!line)
    throw new Error(`config/filesystems.ts did not load: ${run.stderr.toString().slice(0, 500)}`)
  return JSON.parse(line.slice(3))
}

describe('the region database backups are sent to (#95)', () => {
  it('is not the artifacts bucket\'s, which the sites\' environment also names', () => {
    const artifacts = { MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts', MAPS_ARTIFACTS_REGION: 'us-west-2' }
    expect(s3With({ ...artifacts, AWS_REGION: 'us-east-1' }).region).toBe('us-east-1')
  })

  it('still lets the Studio release workflow name its own bucket', () => {
    expect(s3With({ AWS_S3_BUCKET: 'mapshq-artifacts', AWS_REGION: 'us-west-2' })).toEqual({ bucket: 'mapshq-artifacts', region: 'us-west-2' })
  })
})
