import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * A data refresh on the public changelog (#129): written once, when a release
 * becomes the one the API serves (`release:activated`,
 * app/Listeners/Changelog/RecordDataRefresh.ts).
 *
 * The per-country changes are a snapshot taken at the swap, so the entry
 * keeps saying what changed after the builds behind it are pruned. The
 * changes people make by hand (API, dashboard, SDK) are markdown files in
 * content/changelog and need no row.
 */
export default defineModel({
  name: 'ChangelogEntry',
  table: 'changelog_entries',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'changelog_entries_published', columns: ['published_at'] },
  ],

  attributes: {
    /** The release that went live. One entry per release: activating it again does not repeat it. */
    release: { required: true, fillable: true, unique: true, validation: { rule: schema.string().max(100) }, factory: faker => `${faker.date.recent().toISOString().slice(0, 10)}.0` },
    /** The release it replaced, or null for the first one. */
    previousRelease: { required: false, fillable: true, validation: { rule: schema.string().max(100) }, factory: () => null },
    /** When it went live. */
    publishedAt: { required: true, fillable: true, validation: { rule: schema.timestamp() }, factory: () => new Date().toISOString() },
    /** Address points across every country in the release. */
    addressPoints: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1e9 }) },
    /** Per country, its counts and level now and before: `DataRefreshCountry[]` (app/Changelog/data-refresh.ts). */
    countries: { required: true, fillable: true, validation: { rule: schema.json() }, factory: () => JSON.stringify([]) },
  },
} as const)
