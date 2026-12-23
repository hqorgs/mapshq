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

  it('leaves the artifacts bucket a disk of its own, in its own region', () => {
    const run = Bun.spawnSync({
      cmd: [process.execPath, '-e', 'const { disks } = (await import("./config/filesystems.ts")).default; const { disk } = (await import("./config/desktop.ts")).default.macos.updates; console.log("DISK " + JSON.stringify({ disk, ...disks[disk] }))'],
      cwd: ROOT,
      env: { ...process.env, MAPS_ARTIFACTS_BUCKET: 'mapshq-artifacts', MAPS_ARTIFACTS_REGION: 'us-west-2', MAPS_ARTIFACTS_ENDPOINT: '', AWS_REGION: 'us-east-1' },
    })
    const line = run.stdout.toString().split('\n').find(text => text.startsWith('DISK '))
    expect(JSON.parse(line!.slice(5))).toEqual({ disk: 'artifacts', driver: 's3', bucket: 'mapshq-artifacts', region: 'us-west-2', visibility: 'private' })
  })
})
