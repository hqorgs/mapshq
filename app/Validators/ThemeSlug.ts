import { defineValidator } from '@stacksjs/validation'

/** A theme's slug from the path, matched without regard to case or stray spaces. */
export default defineValidator<string>({
  name: 'ThemeSlug',
  message: 'Theme not found',
  runWhenEmpty: true,
  transform: value => String(value ?? '').trim().toLowerCase(),
  validate: slug => slug.length > 0 || 'Theme not found',
})
