import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/** What a country's data reaches, best first; decided by `coverageLevel` (app/Coverage/level.ts). */
export const COVERAGE_LEVELS = ['rooftop', 'interpolated', 'street', 'postcode', 'place'] as const
export type CoverageLevel = typeof COVERAGE_LEVELS[number]

/** Per-country counts for one build; feeds the release gate (#40) and the public coverage page (#128). */
export default defineModel({
  name: 'CountryCoverage',
  table: 'country_coverages',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['IndexBuild'],

  traits: {
    useTimestamps: true,
    useSeeder: { count: 5 },
  },

  indexes: [{ name: 'country_coverages_build_country_unique', columns: ['index_build_id', 'country'], unique: true }],

  attributes: {
    country: { required: true, fillable: true, validation: { rule: schema.string().min(2).max(2) }, factory: faker => faker.helpers.arrayElement(['US', 'FR', 'DE']) },
    addressPoints: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1e8 }) },
    /** Address points placed along an address range or on a parcel rather than on the building (#128). */
    interpolated: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: () => 0 },
    streets: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1e7 }) },
    places: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1e5 }) },
    postcodes: { required: true, fillable: true, default: 0, validation: { rule: schema.number().min(0) }, factory: faker => faker.number.int({ min: 0, max: 1e5 }) },
    level: { required: true, fillable: true, default: 'street', validation: { rule: schema.enum([...COVERAGE_LEVELS]) }, factory: () => 'rooftop' },
    sources: { required: true, fillable: true, validation: { rule: schema.json() }, factory: () => JSON.stringify(['overture-fr']) },
    /** Addresses against homes per state or Land, for the countries measured by region (app/Coverage/regions.ts, #23, #25). */
    regions: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
    // Signed change in address points against the previous published build, as a fraction (-0.02 is a 2% drop).
    deltaFromPrevious: { required: false, fillable: true, validation: { rule: schema.number() }, factory: () => null },
    /** The build's round trip for the country (#43, app/Coverage/roundTrip.ts): sampled records, hit rates per variant, whether the level holds. */
    roundTrip: { required: false, fillable: true, validation: { rule: schema.json() }, factory: () => null },
  },
} as const)
