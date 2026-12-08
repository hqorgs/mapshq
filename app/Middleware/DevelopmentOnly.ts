import { HttpError } from '@stacksjs/error-handling'
import { Middleware } from '@stacksjs/router'
import { isDevelopment } from '../Support/environment'

/**
 * Development-only pages (#114).
 *
 * Answers 404, not 403, everywhere but a developer's machine, so a page such
 * as `/styleguide` does not exist as far as staging and production are
 * concerned (`app/Support/environment.ts` says what counts as development).
 *
 * Usage, in a page: `definePageMeta({ middleware: ['development'] })`
 */
export default new Middleware({
  name: 'DevelopmentOnly',
  priority: 1,

  async handle() {
    if (!isDevelopment())
      throw new HttpError(404, 'Not found.')
  },
})
