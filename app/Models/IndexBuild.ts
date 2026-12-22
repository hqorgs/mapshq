import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'
import { BUILD_STATUSES } from '../Data/BuildState'

/** One run of the index build, from staging to publication (#19). Transitions live in app/Data/BuildState.ts. */
export default defineModel({
  name: 'IndexBuild',
  table: 'index_builds',
  primaryKey: 'id',
  autoIncrement: true,
  hasMany: ['BuildArtifact', 'CountryCoverage'],

  belongsToMany: {
    sourceReleases: {
      model: 'SourceRelease',
      table: 'index_build_source_releases',
      foreignKey: 'index_build_id',
      relatedKey: 'source_release_id',
      pivot: { timestamps: true, uniques: [['index_build_id', 'source_release_id']] },
    },
  },

  traits: {
    useTimestamps: true,
    useSeeder: { count: 3 },
  },

  indexes: [{ name: 'index_builds_release_unique', columns: ['release'], unique: true }],

  attributes: {
    release: { required: true, fillable: true, unique: true, validation: { rule: schema.string().max(64) }, factory: faker => `${faker.date.recent().toISOString().slice(0, 10)}.${faker.number.int({ min: 0, max: 9 })}` },
    status: { required: true, fillable: true, default: 'queued', validation: { rule: schema.enum([...BUILD_STATUSES]) }, factory: () => 'queued' },
    startedAt: { required: false, fillable: true, validation: { rule: schema.timestamp() }, factory: () => null },
    finishedAt: { required: false, fillable: true, validation: { rule: schema.timestamp() }, factory: () => null },
    schemaVersion: { required: true, fillable: true, default: '1', validation: { rule: schema.string().max(32) }, factory: () => '1' },
    error: { required: false, fillable: true, validation: { rule: schema.string().max(10000) }, factory: () => null },
    // Progress per country and step: { "FR": { "staging": "done", "normalizing": "running" }, ... }
    steps: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => JSON.stringify({}) },
    // Id stability from the release before (#58): { "from": "2026-10-21.0", "streets": { before, kept, added, share }, "addresses": { ... } }
    idStability: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
    // The release gate's report (#40, app/Data/Gate.ts `GateReport`), including an override and its reason.
    gate: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
    // What started the build: `manual` (buddy maps:build) or `refresh`, the scheduled refresh (#42).
    trigger: { required: true, fillable: true, default: 'manual', validation: { rule: schema.enum(['manual', 'refresh']) }, factory: () => 'manual' },
    // The queue batch of the build's countries (#37), so staff can cancel it (#126).
    batchId: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => null },
    // When staff cancelled the build (#126); cleared when it is resumed.
    cancelledAt: { required: false, fillable: true, validation: { rule: schema.timestamp() }, factory: () => null },
    // The build report (#42, app/Data/Refresh.ts `BuildReport`): outcome, per-country diff, golden and coverage figures, duration, cost.
    report: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
    // A build on the rented builder machine (#38): its ts-cloud job run id, read back by the reaper (app/Data/RemoteBuild.ts).
    builderRun: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => null },
    // The machine it ran on: instance id, type and market (`i-0a73... m7gd.4xlarge on-demand`).
    builderMachine: { required: false, fillable: true, validation: { rule: schema.string().max(128) }, factory: () => null },
    // The machine's last heartbeat (app/Data/RemoteBuild.ts `BuilderHeartbeat`): when it reported and the last lines it logged.
    builderHeartbeat: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
  },
} as const)
