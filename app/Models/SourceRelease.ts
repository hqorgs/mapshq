import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/** One fetched version of a data source (#18). */
export default defineModel({
  name: 'SourceRelease',
  table: 'source_releases',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['DataSource'],

  traits: {
    useTimestamps: true,
    useSeeder: { count: 5 },
  },

  indexes: [{ name: 'source_releases_source_version_unique', columns: ['data_source_id', 'version'], unique: true }],

  attributes: {
    version: { required: true, fillable: true, validation: { rule: schema.string().max(100) }, factory: () => '2026-11-18.0' },
    url: { required: false, fillable: true, validation: { rule: schema.string().max(1000) }, factory: () => 's3://overturemaps-us-west-2/release/2026-11-18.0/theme=addresses/type=address/' },
    fetchedAt: { required: false, fillable: true, validation: { rule: schema.timestamp() }, factory: () => null },
    rowCount: { required: false, fillable: true, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 1000, max: 1_000_000 }) },
    checksum: { required: false, fillable: true, validation: { rule: schema.string().max(128) }, factory: faker => faker.string.hexadecimal({ length: 64, prefix: '' }) },
    schemaVersion: { required: false, fillable: true, validation: { rule: schema.string().max(32) }, factory: () => '1' },
  },
} as const)
