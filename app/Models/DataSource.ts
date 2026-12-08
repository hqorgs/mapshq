import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/** One address, street, place or postcode source and its licence terms (#18, docs/legal/data-licences.md). */
export const PROVIDERS = ['corrections', 'overture', 'nad', 'openaddresses', 'national', 'osm', 'geonames', 'tiger'] as const
export const SOURCE_TIERS = ['address', 'street', 'place', 'postcode', 'poi'] as const
export const SOURCE_STATUSES = ['approved', 'conditional', 'blocked', 'pending'] as const

export default defineModel({
  name: 'DataSource',
  table: 'data_sources',
  primaryKey: 'id',
  autoIncrement: true,
  hasMany: ['SourceRelease'],

  traits: {
    useTimestamps: true,
    // No factory rows: the registry is real data, seeded from the coverage matrix by
    // database/seeders/DataSourceSeeder.ts (#20).
  },

  indexes: [{ name: 'data_sources_slug_unique', columns: ['slug'], unique: true }],

  attributes: {
    slug: { required: true, fillable: true, unique: true, validation: { rule: schema.string().max(100) }, factory: faker => faker.helpers.slugify(faker.lorem.words(3)).toLowerCase() },
    name: { required: true, fillable: true, validation: { rule: schema.string().max(255) }, factory: faker => faker.company.name() },
    country: { required: true, fillable: true, validation: { rule: schema.string().min(2).max(2) }, factory: faker => faker.helpers.arrayElement(['US', 'FR', 'DE', 'CA']) },
    region: { required: false, fillable: true, validation: { rule: schema.string().max(100) }, factory: () => null },
    provider: { required: true, fillable: true, validation: { rule: schema.enum([...PROVIDERS]) }, factory: faker => faker.helpers.arrayElement([...PROVIDERS]) },
    tier: { required: true, fillable: true, default: 'address', validation: { rule: schema.enum([...SOURCE_TIERS]) }, factory: () => 'address' },
    licenseSpdx: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => 'CC-BY-4.0' },
    licenseName: { required: false, fillable: true, validation: { rule: schema.string().max(255) }, factory: () => 'Creative Commons Attribution 4.0' },
    licenseUrl: { required: false, fillable: true, validation: { rule: schema.string().max(500) }, factory: () => 'https://creativecommons.org/licenses/by/4.0/' },
    attributionText: { required: false, fillable: true, validation: { rule: schema.string().max(1000) }, factory: faker => faker.company.name() },
    shareAlike: { required: true, fillable: true, default: false, validation: { rule: schema.boolean() }, factory: () => false },
    allowsPermanentStorage: { required: true, fillable: true, default: false, validation: { rule: schema.boolean() }, factory: () => false },
    status: { required: true, fillable: true, default: 'pending', validation: { rule: schema.enum([...SOURCE_STATUSES]) }, factory: () => 'approved' },
    notes: { required: false, fillable: true, validation: { rule: schema.string().max(5000) }, factory: () => null },
  },
} as const)
