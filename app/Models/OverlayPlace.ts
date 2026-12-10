import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Private per-project address or place overlay (#153).
 *
 * Stored in the application database (never in shared Typesense collections)
 * so each customer project can add warehouses, new developments or internal
 * site names that merge into `/v1/suggest` and `/v1/search` exclusively for
 * that project's API keys.
 */
export default defineModel({
  name: 'OverlayPlace',
  table: 'overlay_places',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Project'],

  traits: {
    useTimestamps: true,
  },

  indexes: [
    { name: 'overlay_places_public_id_unique', columns: ['public_id'], unique: true },
    { name: 'overlay_places_project_norm_unique', columns: ['project_id', 'normalized_name'], unique: true },
    { name: 'overlay_places_team_project', columns: ['team_id', 'project_id'] },
  ],

  attributes: {
    publicId: { required: true, fillable: false, validation: { rule: schema.string().min(10).max(64) }, factory: () => 'ovl_0000000000000000' },
    teamId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    projectId: { required: true, fillable: false, foreignKey: false, validation: { rule: schema.number().min(1) }, factory: () => 1 },
    label: { required: true, fillable: true, validation: { rule: schema.string().min(1).max(200) }, factory: () => 'Warehouse A' },
    normalizedName: { required: true, fillable: false, validation: { rule: schema.string().min(1).max(200) }, factory: () => 'warehouse a' },
    aliases: { required: false, fillable: true, validation: { rule: schema.string().max(2000) }, factory: () => null },
    normalizedAliases: { required: false, fillable: false, validation: { rule: schema.string().max(2000) }, factory: () => null },
    placeType: { required: true, fillable: true, default: 'address', validation: { rule: schema.enum(['address', 'place']) }, factory: () => 'address' },
    houseNumber: { required: false, fillable: true, validation: { rule: schema.string().max(32) }, factory: () => null },
    street: { required: false, fillable: true, validation: { rule: schema.string().max(200) }, factory: () => null },
    unit: { required: false, fillable: true, validation: { rule: schema.string().max(64) }, factory: () => null },
    city: { required: false, fillable: true, validation: { rule: schema.string().max(120) }, factory: () => null },
    region: { required: false, fillable: true, validation: { rule: schema.string().max(120) }, factory: () => null },
    postcode: { required: false, fillable: true, validation: { rule: schema.string().max(32) }, factory: () => null },
    country: { required: true, fillable: true, default: 'US', validation: { rule: schema.string().min(2).max(2) }, factory: () => 'US' },
    // Coordinates are doubles: `number()` is an integer column on PostgreSQL, which rounded every one to a whole degree.
    lat: { type: 'double', required: true, fillable: true, validation: { rule: schema.number().min(-90).max(90) }, factory: () => 38.8977 },
    lng: { type: 'double', required: true, fillable: true, validation: { rule: schema.number().min(-180).max(180) }, factory: () => -77.0365 },
  },
} as const)
