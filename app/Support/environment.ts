import { config } from '@stacksjs/config'

/**
 * APP_ENV values that mean a developer's machine (#114, #15). An allowlist on
 * purpose: an unset or unexpected APP_ENV counts as not development.
 */
export const DEVELOPMENT_ENVIRONMENTS: readonly string[] = ['local', 'development', 'dev']

/** Whether `env` (APP_ENV by default) names a developer's machine. */
export function isDevelopment(env: unknown = config.app.env): boolean {
  return DEVELOPMENT_ENVIRONMENTS.includes(String(env ?? ''))
}
