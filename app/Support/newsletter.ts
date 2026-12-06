/**
 * The changelog and blog subscribe form (#129), on CommsHQ.
 *
 * CommsHQ hosts the form: the page posts an address straight to its submit
 * URL, CommsHQ records the consent, sends the confirmation and adds the
 * person to the MapsHQ audience once they confirm, then sends them back to
 * `/?subscribed=1`. MapsHQ stores no address and needs no consent records of
 * its own. The form is made the first time it is asked for and is the same
 * one after (`provisionCommsHqSignupForm`); it only takes signups from the
 * site's own https origin.
 *
 * Without a CommsHQ key, or on a site without an https origin (local
 * development), there is no form and the pages leave it out.
 */
import { config } from '@stacksjs/config'
import type { CommsHqApiResult, CommsHqSignupFormInput, CommsHqSignupFormResult } from '@stacksjs/email/drivers/commshq'
import { provisionCommsHqSignupForm } from '@stacksjs/email/drivers/commshq'
import { log } from '@stacksjs/logging'
import { siteUrl } from './seo'

export const NEWSLETTER_LIST = 'MapsHQ changelog'
/** How long a failed provisioning is remembered before it is tried again. */
const RETRY_MS = 5 * 60_000

export interface SignupForm {
  /** Where the form posts its `email` field. */
  submitUrl: string
}

type Provision = (input: CommsHqSignupFormInput) => Promise<CommsHqApiResult<CommsHqSignupFormResult>>

let cached: { at: number, value: Promise<SignupForm | null> } | undefined

/** The site's https origin, or null when it has none a form may be on. */
export function formOrigin(url: string = siteUrl()): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname.includes('.') ? parsed.origin : null
  }
  catch {
    return null
  }
}

/**
 * The subscribe form, or null when there is none to show. A form, once made,
 * is remembered for the life of the process; a failure for {@link RETRY_MS}.
 */
export function signupForm(options: { provision?: Provision, now?: number } = {}): Promise<SignupForm | null> {
  const now = options.now ?? Date.now()
  if (cached && (now - cached.at < RETRY_MS))
    return cached.value
  const value = provisionForm(options.provision ?? provisionCommsHqSignupForm)
  const entry = { at: now, value }
  cached = entry
  // A form stays remembered; only a missing one is asked for again after RETRY_MS.
  value.then((form) => {
    if (form && cached === entry)
      cached = { at: Number.POSITIVE_INFINITY, value }
  }).catch(() => {})
  return value
}

async function provisionForm(provision: Provision): Promise<SignupForm | null> {
  const origin = formOrigin()
  if (!config.services?.commshq?.key || !origin)
    return null
  const result = await provision({ origin, listName: NEWSLETTER_LIST })
  if (!result.ok) {
    log.warn(`Newsletter: CommsHQ refused the signup form (${result.status ?? 'no response'}): ${result.error}`)
    return null
  }
  return { submitUrl: result.data.submitUrl }
}

/** Forget the form (tests). */
export function clearSignupForm(): void {
  cached = undefined
}
