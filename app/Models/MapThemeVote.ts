import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation/runtime'

/**
 * One user's upvote on a theme in the MapsHQ Theme Gallery.
 *
 * Keyed by `(theme_slug, user_id)` so signed-in users can upvote both built-in
 * / Snazzy Maps classic themes and community-submitted `MapTheme` rows with a
 * single unique constraint and clean toggle semantics.
 */
export default defineModel({
  name: 'MapThemeVote',
  table: 'map_theme_votes',
  primaryKey: 'id',
  autoIncrement: true,
  traits: {
    useTimestamps: true,
    gdpr: { subject: 'user_id', erasure: 'delete', basis: 'contract', purpose: 'Votes for themes in the gallery' },
  },
  belongsTo: ['MapTheme', 'User'],
  indexes: [
    { name: 'map_theme_votes_slug_user_unique', columns: ['theme_slug', 'user_id'], unique: true },
    { name: 'map_theme_votes_slug_index', columns: ['theme_slug'] },
    { name: 'map_theme_votes_user_index', columns: ['user_id'] },
  ],
  attributes: {
    themeSlug: {
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
    },
    mapThemeId: {
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    userId: {
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
  },
})
