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

/**
 * `maps:load` and `maps:sample --load` switch the release pointer without the
 * canary, which is right on a developer's machine and wrong anywhere else: a
 * sample (a few city blocks per country) went live on production that way and
 * left search answering nothing. Outside development the only way to change
 * the live release is `maps:publish`, which verifies, loads and canaries first.
 */
export function assertPointerChangeAllowed(command: string, release: string | undefined, env: unknown = config.app.env): void {
  if (isDevelopment(env))
    return
  throw new Error(`${command} switches the live release without the canary, so it runs only where APP_ENV is ${DEVELOPMENT_ENVIRONMENTS.join(', ')} (this is ${String(env ?? 'unset')}). Take a release live with buddy maps:publish --release ${release ?? '<id>'}.`)
}
