import type { JobMachineApi } from '@stacksjs/ts-cloud/drivers'
import { jobRunKeys } from '@stacksjs/ts-cloud/drivers'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { config } from '@stacksjs/config'
import { emailsTo, mailFake, restoreMail } from '@stacksjs/testing'
import { refreshDatabase } from '@stacksjs/testing/database'
import { buildDetail } from '../../app/Admin/pipeline'
import { activeBuild, enterStatus } from '../../app/Data/BuildProgress'
import { builderJob, mirrorHeartbeats, mirrorRun, reapRemoteBuilds, RemoteBuildRefused, runningCommit, startRemoteBuild } from '../../app/Data/RemoteBuild'
import IndexBuild from '../../app/Models/IndexBuild'

const OPS = 'ops@example.test'
const refresh = config.mapshq.refresh as { publish: 'auto' | 'approval', reportEmail: string, builderHourlyCost: number }
const saved = { ...refresh }
const SHA = 'c926625c0ffee0000000000000000000000000aa'

/** A fake AWS: EC2 that always launches, an in-memory bucket, SSH that succeeds. */
function fakeApi(options: { credentials?: boolean } = {}) {
  const objects = new Map<string, string>()
  const launched: any[] = []
  const ended: string[] = []
  const api: JobMachineApi = {
    ec2: {
      describeInstances: async (params: any) => params?.InstanceIds
        ? { Reservations: [{ Instances: [{ InstanceId: params.InstanceIds[0], State: { Name: 'running' }, PublicIpAddress: '203.0.113.7' }] }] }
        : { Reservations: [] },
      runInstances: async (params: any) => { launched.push(params); return { Instances: [{ InstanceId: 'i-builder' }] } },
      terminateInstances: async (ids: string[]) => { ended.push(...ids); return {} },
      importKeyPair: async () => ({}),
      deleteKeyPair: async () => {},
      describeKeyPairs: async () => ({ KeyPairs: [] }),
      createSecurityGroup: async () => ({ GroupId: 'sg-builder' }),
      authorizeSecurityGroupIngress: async () => {},
      describeSecurityGroups: async () => ({ SecurityGroups: [] }),
      deleteSecurityGroup: async () => {},
    } as any,
    image: async () => 'ami-arm',
    store: {
      write: async (key, body) => { objects.set(key, body) },
      read: async key => objects.get(key) ?? null,
      delete: async (key) => { objects.delete(key) },
      list: async prefix => [...objects.keys()].filter(key => key.startsWith(prefix)),
    },
    ssh: async (_ip, _key, command) => ({ code: 0, out: command.includes('echo launched') ? 'launched\n' : '' }),
    keygen: async () => ({ privateKeyPath: '/tmp/fixture-key', publicKey: 'ssh-ed25519 AAAA fixture', cleanup: () => {} }),
    launcherIp: async () => '198.51.100.9',
    readFile: () => '#!/bin/bash\necho building\n',
    env: options.credentials === false ? {} : { MAPS_BUILDER_AWS_ACCESS_KEY_ID: 'AKIAFIXTURE', MAPS_BUILDER_AWS_SECRET_ACCESS_KEY: 'fixture-secret' },
    now: () => Date.parse('2026-12-11T18:00:00Z'),
    sleep: async () => {},
  }
  return { api, objects, launched, ended }
}

const gate = {
  release: 'remote-pass',
  previous: null,
  at: '2026-12-11T20:00:00.000Z',
  passed: true,
  failures: [] as string[],
  warnings: [],
  counts: [{ country: 'FR', metric: 'addressPoints', previous: null, current: 100, change: null, verdict: 'ok' }],
  structure: [],
  golden: { reports: [{ country: 'FR', byClass: { clean: { rows: 10, recallAt1: 1, recallAt5: 1 } }, medianKeystrokes: 9, failures: [], pinnedFailures: 0 }], verdict: { ok: true, reasons: [] }, countriesWithoutQueries: [] },
  coverage: null,
}

beforeAll(async () => {
  await refreshDatabase()
  Object.assign(refresh, { reportEmail: OPS, builderHourlyCost: 0.82 })
})
afterAll(() => {
  Object.assign(config.mapshq.refresh, saved)
})

describe('remote builds: starting one on the builder (#38)', () => {
  it('passes the release, countries, commit and hourly rate to the machine', () => {
    const job = builderJob({ release: '2026-11-18.0', countries: ['FR', 'DE'], overture: '2026-11-18.0', market: 'on-demand', commit: SHA })
    expect(job.market).toBe('on-demand')
    expect(job.env).toMatchObject({ MAPS_BUILD_RELEASE: '2026-11-18.0', MAPS_BUILD_COUNTRIES: 'FR,DE', MAPS_BUILD_OVERTURE: '2026-11-18.0', MAPS_BUILD_UPLOAD: 'true', MAPS_BUILDER_COMMIT: SHA, MAPS_BUILDER_HOURLY_COST: '0.82' })
  })

  it('builds the commit this host runs, as Stacks loads it from the release', () => {
    expect(runningCommit({ APP_RELEASE: SHA })).toBe(SHA)
    expect(runningCommit({ APP_RELEASE: 'local' })).toBeNull()
    expect(runningCommit({})).toBeNull()
  })

  it('records the run and the machine on a new build', async () => {
    const { api, launched } = fakeApi()
    const started = await startRemoteBuild({ release: 'remote-ok', countries: ['FR'], market: 'on-demand', commit: SHA }, api)
    expect(launched).toHaveLength(1)
    expect(started).toMatchObject({ instanceId: 'i-builder', market: 'on-demand', commit: SHA })
    const build = IndexBuild.find(started.buildId)!
    expect(build.status).toBe('staging')
    expect(build.builderRun).toBe(started.runId)
    expect(String(build.builderMachine)).toStartWith('i-builder ')
    expect(build.startedAt).toBeTruthy()
  })

  it('refuses while another build holds the builder', async () => {
    const { api, launched } = fakeApi()
    expect(startRemoteBuild({ release: 'remote-second', commit: SHA }, api)).rejects.toThrow(RemoteBuildRefused)
    expect(launched).toHaveLength(0)
    await IndexBuild.where('release', 'remote-ok').first()!.update({ status: 'failed' })
  })

  it('is not held off by a finished sample release, only by work and by the gate', async () => {
    const at = '2026-12-10 18:04:06'
    // What `maps:sample` records: complete, and never moving on from `emitting`.
    const { id } = await IndexBuild.create({ release: 'remote-sample', status: 'emitting', startedAt: at, finishedAt: at })
    const sample = () => IndexBuild.find(id as number)!
    expect(activeBuild()).toBeNull()
    await sample().update({ finishedAt: null })
    expect(activeBuild()?.release).toBe('remote-sample')
    // Waiting for approval, a build holds on although its work is over.
    await sample().update({ status: 'gating', finishedAt: at })
    expect(activeBuild()?.release).toBe('remote-sample')
    // A failed build that is resumed is at work again.
    await sample().update({ status: 'failed', finishedAt: at })
    expect(activeBuild()).toBeNull()
    await enterStatus(sample(), 'staging')
    expect(activeBuild()?.release).toBe('remote-sample')
    expect(sample().finishedAt).toBeNull()
    await sample().delete()
  })

  it('refuses a release id that exists', async () => {
    const { api } = fakeApi()
    expect(startRemoteBuild({ release: 'remote-ok', commit: SHA }, api)).rejects.toThrow('exists already')
  })

  it('goes on from a failed build of that release, on the same row (#457)', async () => {
    const { api } = fakeApi()
    const row = await IndexBuild.create({ release: 'remote-again', trigger: 'refresh', status: 'uploaded', startedAt: '2026-12-11T10:00:00Z' })
    const id = row.id as number
    await expect(startRemoteBuild({ release: 'remote-again', commit: SHA, resume: true }, api)).rejects.toThrow('only a failed one')
    await expect(startRemoteBuild({ release: 'remote-never', commit: SHA, resume: true }, api)).rejects.toThrow('does not exist')
    await IndexBuild.find(id)!.update({ status: 'failed', error: 'UNIQUE constraint failed', finishedAt: '2026-12-11T14:00:00Z' })
    // Without its keys no machine starts, and the failed build stays as it was.
    await expect(startRemoteBuild({ release: 'remote-again', commit: SHA, resume: true }, fakeApi({ credentials: false }).api)).rejects.toThrow('MAPS_BUILDER_AWS_ACCESS_KEY_ID')
    expect(IndexBuild.find(id)).toMatchObject({ status: 'failed', error: 'UNIQUE constraint failed' })
    expect((await startRemoteBuild({ release: 'remote-again', commit: SHA, resume: true }, api)).buildId).toBe(id)
    const again = IndexBuild.find(id)!
    expect([again.status, again.error ?? null, again.finishedAt ?? null]).toEqual(['staging', null, null])
    // The builder is free for the tests that follow.
    await again.update({ status: 'failed' })
    expect(builderJob({ release: 'x', resume: true }).env.MAPS_BUILD_RESUME).toBe('true')
    expect(builderJob({ release: 'x' }).env.MAPS_BUILD_RESUME).toBe('')
  })

  it('leaves no build behind when the machine could not be started', async () => {
    const { api } = fakeApi({ credentials: false })
    expect(startRemoteBuild({ release: 'remote-nokeys', commit: SHA }, api)).rejects.toThrow('MAPS_BUILDER_AWS_ACCESS_KEY_ID')
    await Bun.sleep(10)
    expect(IndexBuild.where('release', 'remote-nokeys').first()).toBeUndefined()
  })
})

describe('remote builds: recording the outcome (#38, #42)', () => {
  async function started(release: string, runId: string) {
    const build = await IndexBuild.create({ release, trigger: 'refresh', status: 'staging', startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), builderRun: runId, builderMachine: 'i-builder m7gd.4xlarge on-demand' })
    return build.id as number
  }
  const keyOf = (runId: string) => `${builderJob({ release: 'x' }).artifact.prefix}/${runId}/builds.json`

  it('copies a running machine\'s heartbeat onto its build, and leaves a finished or unread one alone', async () => {
    const { api, objects } = fakeApi()
    const job = builderJob({ release: 'remote-beat' })
    const id = await started('remote-beat', 'run-beat')
    const silent = await started('remote-silent', 'run-silent')
    const beat = { state: 'RUNNING', job: 'index-build', runId: 'run-beat', tail: Array.from({ length: 14 }, (_, i) => `line ${i}`), updatedAt: '2026-12-11T18:05:00Z' }
    objects.set(jobRunKeys(job, 'run-beat').status, JSON.stringify(beat))

    expect(await mirrorHeartbeats(api, job)).toBe(1)
    const kept = JSON.parse(String(IndexBuild.find(id)!.builderHeartbeat)) as { at: string, state: string, tail: string[] }
    expect(kept).toMatchObject({ at: '2026-12-11T18:05:00Z', state: 'RUNNING' })
    expect(kept.tail).toEqual(Array.from({ length: 10 }, (_, i) => `line ${i + 4}`))
    expect(IndexBuild.find(silent)!.builderHeartbeat).toBeNull()
    expect((await buildDetail(id))!.builder).toEqual({ machine: 'i-builder m7gd.4xlarge on-demand', heartbeat: kept as never })

    // A bucket that does not answer must not keep the reaper from judging the run.
    expect(await mirrorHeartbeats({ ...api, store: { ...api.store, read: async () => { throw new Error('bucket down') } } }, job)).toBe(0)
    for (const build of [id, silent]) await IndexBuild.find(build)!.update({ finishedAt: new Date().toISOString() })
    expect(await mirrorHeartbeats(api, job)).toBe(0)
  })

  it('ends the machine of a build that logs nothing new for three hours, though it goes on reporting', async () => {
    mailFake()
    const { api, objects, ended } = fakeApi()
    const job = builderJob({ release: 'remote-hung' })
    const id = await started('remote-hung', 'run-hung')
    const start = api.now()
    const beat = async (hours: number, line: string): Promise<string[]> => {
      objects.set(jobRunKeys(job, 'run-hung').status, JSON.stringify({ state: 'RUNNING', job: 'index-build', runId: 'run-hung', tail: ['staging GR', line], updatedAt: new Date(start + hours * 3_600_000).toISOString() }))
      await mirrorHeartbeats({ ...api, now: () => start + hours * 3_600_000 }, job)
      return ended
    }
    expect(await beat(0, 'conflating GR')).toEqual([])
    expect(await beat(2, 'clustering GR')).toEqual([])
    expect(await beat(4.9, 'clustering GR')).toEqual([])
    expect(await beat(5.1, 'clustering GR')).toEqual(['i-builder'])
    await mirrorRun({ job: 'index-build', runId: 'run-hung', outcome: 'failed', reason: 'the machine is gone', tail: [] }, { ...api, now: () => start + 5.2 * 3_600_000 }, job)
    expect(String(IndexBuild.find(id)!.error)).toContain('the builder hung: it logged nothing new after 2026-12-11T20:00:00.000Z')
    restoreMail()
  })

  it('mirrors a gate-passed upload, reports it, and publishes it only when publish is auto', async () => {
    mailFake()
    const { api, objects } = fakeApi()
    const job = builderJob({ release: 'remote-pass' })
    const id = await started('remote-pass', 'run-pass')
    objects.set(keyOf('run-pass'), JSON.stringify([{ id: 1, release: 'remote-pass', status: 'uploaded', error: null, gate: JSON.stringify(gate), report: null, steps: '{"FR":{"stage":"done"}}' }]))

    Object.assign(refresh, { publish: 'approval' })
    const outcome = await mirrorRun({ job: 'index-build', runId: 'run-pass', outcome: 'succeeded', reason: 'finished', tail: [] }, api, job)
    expect(outcome).toEqual({ release: 'remote-pass', status: 'uploaded', publish: false })
    const build = IndexBuild.find(id)!
    expect(build.status).toBe('uploaded')
    expect(build.finishedAt).toBeTruthy()
    expect(JSON.parse(String(build.gate))).toMatchObject({ passed: true })
    expect(JSON.parse(String(build.report))).toMatchObject({ costUsd: expect.any(Number) })
    expect(emailsTo(OPS).length).toBeGreaterThan(0)

    // Mirroring again (a retried reaper pass) changes nothing.
    Object.assign(refresh, { publish: 'auto' })
    expect(await mirrorRun({ job: 'index-build', runId: 'run-pass', outcome: 'succeeded', reason: 'finished', tail: [] }, api, job)).toEqual({ release: 'remote-pass', status: 'uploaded', publish: true })
    restoreMail()
  })

  it('fails the build with the builder\'s own error and the last lines of the run', async () => {
    mailFake()
    const { api, objects } = fakeApi()
    const job = builderJob({ release: 'remote-fail' })
    const id = await started('remote-fail', 'run-fail')
    objects.set(`${job.artifact.prefix}/_runs/run-fail/job.log`, 'staging FR\nassembling\nError: streets-eu-north.jsonl.zst:416767: name is empty\n')
    const outcome = await mirrorRun({ job: 'index-build', runId: 'run-fail', outcome: 'failed', reason: 'exit 1', tail: ['tail'] }, api, job)
    expect(outcome).toMatchObject({ release: 'remote-fail', status: 'failed', publish: false })
    const build = IndexBuild.find(id)!
    expect(build.status).toBe('failed')
    expect(String(build.error)).toContain('the builder run failed: exit 1')
    expect(String(build.error)).toContain('name is empty')
    const mail = emailsTo(OPS)
    expect(mail.some(m => String(m.subject).includes('remote-fail'))).toBe(true)
    restoreMail()
  })

  it('fails a build the gate stopped, with the gate kept for the build page', async () => {
    const { api, objects } = fakeApi()
    const job = builderJob({ release: 'remote-gated' })
    const id = await started('remote-gated', 'run-gated')
    const times = [{ country: 'FR', seconds: 991, steps: { staging: 400, clustering: 591 } }]
    const failed = { ...gate, passed: false, failures: ['FR golden recall 50% < 95%'], times }
    objects.set(keyOf('run-gated'), JSON.stringify([{ id: 1, release: 'remote-gated', status: 'failed', error: 'gate: FR golden recall 50% < 95%', gate: JSON.stringify(failed), report: null, steps: null }]))
    await mirrorRun({ job: 'index-build', runId: 'run-gated', outcome: 'succeeded', reason: 'finished', tail: [] }, api, job)
    const build = IndexBuild.find(id)!
    expect(build.status).toBe('failed')
    expect(String(build.error)).toStartWith('gate: FR golden recall')
    // The builder measured its countries, and its files are gone with it (#369).
    expect(JSON.parse(String(build.report)).times).toEqual(times)
    expect(JSON.parse(String(build.gate))).toMatchObject({ passed: false })
  })

  it('tells ops how a benchmark ended, once, and never publishes it (#6)', async () => {
    const { api, objects } = fakeApi()
    const key = 'jobs/benchmark/_runs/20261225t010000z/status.json'
    objects.set(key, JSON.stringify({ state: 'DONE', job: 'benchmark', runId: '20261225t010000z', step: 'upload', line: 'finished', tail: [], updatedAt: '2026-12-25T09:00:00Z' }))
    const published: string[] = []
    mailFake()
    try {
      for (let pass = 0; pass < 2; pass++)
        await reapRemoteBuilds(async (release) => { published.push(release) }, api)
      const subjects = emailsTo(OPS).map(mail => mail.subject).filter(subject => subject?.includes('benchmark'))
      expect(subjects).toEqual(['MapsHQ benchmark run 20261225t010000z: succeeded'])
      expect(published).toEqual([])
      expect(JSON.parse(objects.get(key)!).reportedAt).toBeTruthy()
    }
    finally {
      restoreMail()
    }
  })

  it('tells ops of a run no build started', async () => {
    mailFake()
    const { api } = fakeApi()
    expect(await mirrorRun({ job: 'index-build', runId: 'run-manual', outcome: 'failed', reason: 'silent for 90 minutes', tail: [] }, api, builderJob({ release: 'x' }))).toBeNull()
    expect(emailsTo(OPS).some(m => String(m.subject) === 'MapsHQ builder run run-manual: failed')).toBe(true)
    restoreMail()
  })
})
