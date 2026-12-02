import { config } from '@stacksjs/config'
import { HttpError } from '@stacksjs/error-handling'
import { Middleware } from '@stacksjs/router'

/**
 * Development-only pages (#114).
 *
 * Answers 404, not 403, everywhere but a developer's machine, so a page such
 * as `/styleguide` does not exist as far as staging and production are
 * concerned. An allowlist on purpose: an unset or unexpected APP_ENV counts as
 * not development.
 *
 * Usage, in a page: `definePageMeta({ middleware: ['development'] })`
 */
const DEVELOPMENT_ENVIRONMENTS = ['local', 'development', 'dev']

export default new Middleware({
  name: 'DevelopmentOnly',
  priority: 1,

  async handle() {
    if (!DEVELOPMENT_ENVIRONMENTS.includes(String(config.app.env ?? '')))
      throw new HttpError(404, 'Not found.')
  },
})
