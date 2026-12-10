import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'
import { MANIFEST_FILE_KINDS } from '../Data/ArtifactKinds'

/**
 * Every kind of file a release manifest lists (#39), ADR 0002's degraded-mode
 * `prefix` index among them, plus the manifest itself. Each kind once: the
 * list becomes a Postgres enum, which refuses a repeated label.
 */
export const ARTIFACT_KINDS = [...MANIFEST_FILE_KINDS, 'manifest'] as const

/** One file a build produced (#19, #39); `path` is its object key once uploaded. */
export default defineModel({
  name: 'BuildArtifact',
  table: 'build_artifacts',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['IndexBuild'],

  traits: {
    useTimestamps: true,
    useSeeder: { count: 5 },
  },

  indexes: [{ name: 'build_artifacts_build_kind_shard_unique', columns: ['index_build_id', 'kind', 'shard'], unique: true }],

  attributes: {
    kind: { required: true, fillable: true, validation: { rule: schema.enum([...ARTIFACT_KINDS]) }, factory: () => 'streets' },
    shard: { required: true, fillable: true, default: 'all', validation: { rule: schema.string().max(32) }, factory: () => 'fr' },
    path: { required: true, fillable: true, validation: { rule: schema.string().max(1000) }, factory: () => 'releases/2026-12-01.0/streets-fr.jsonl.zst' },
    bytes: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 1, max: 1e9 }) },
    sha256: { required: true, fillable: true, validation: { rule: schema.string().max(64) }, factory: faker => faker.string.hexadecimal({ length: 64, prefix: '' }) },
    rows: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 1, max: 1e7 }) },
    // Hash of the content independent of build metadata; equal hashes mean a shard can be skipped on swap (#41).
    contentHash: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => null },
  },
} as const)
