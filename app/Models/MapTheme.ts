import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * Community-submitted map themes for the public MapsHQ Theme Gallery.
 *
 * Built-in & Snazzy Maps classic themes ship directly in `ts-maps`
 * (`listThemes()`), while user-submitted custom themes (built from color
 * overrides or imported Snazzy Maps JSON) live here and pair with
 * `MapThemeVote` for community upvoting.
 */
export default defineModel({
  name: 'MapTheme',
  table: 'map_themes',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useUuid: true,
    useTimestamps: true,
    // The theme stays for those who use it, without its author's name.
    gdpr: { erasure: 'anonymize', basis: 'contract', purpose: 'Themes shared in the gallery' },
  },
  belongsTo: ['User'],
  hasMany: ['MapThemeVote'],
  indexes: [
    { name: 'map_themes_slug_unique', columns: ['slug'], unique: true },
    { name: 'map_themes_status_votes', columns: ['status', 'votes_count'] },
    { name: 'map_themes_user_id', columns: ['user_id'] },
  ],
  attributes: {
    userId: {
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    slug: {
      fillable: true,
      unique: true,
      validation: { rule: schema.string().min(2).max(80) },
    },
    name: {
      fillable: true,
      validation: { rule: schema.string().min(2).max(80) },
    },
    description: {
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(400) },
    },
    authorName: {
      personal: { anonymize: 'Former member' },
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
    },
    mode: {
      fillable: true,
      default: 'light',
      validation: { rule: schema.enum(['light', 'dark']) },
    },
    category: {
      fillable: true,
      default: 'community',
      validation: { rule: schema.enum(['default', 'minimal', 'dark', 'vibrant', 'retro', 'nature', 'snazzy', 'community']) },
    },
    baseTheme: {
      fillable: true,
      default: 'light',
      validation: { rule: schema.string().min(1).max(60) },
    },
    palette: {
      fillable: true,
      validation: { rule: schema.string().min(2) },
    },
    tags: {
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(400) },
    },
    sourceUrl: {
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    votesCount: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    status: {
      fillable: true,
      default: 'published',
      validation: { rule: schema.enum(['published', 'pending', 'archived']) },
    },
    featured: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
  },
})
