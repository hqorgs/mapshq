/**
 * What an API answer that was not a success says to the person at a dashboard
 * page, and what they can do about it.
 */

/**
 * The answer's own sentence, or `fallback`. The framework's errors carry a
 * sentence in `message` beside the status name in `error` ("Forbidden"); the
 * app's own put the sentence in `error` alone.
 */
export function apiMessage(data: any, fallback: string): string {
  return String(data?.message || data?.error || fallback)
}

export interface ApiRefusal {
  /** `role`: the member's role does not allow it, so there is no next step of their own. */
  reason: 'role' | 'email' | 'terms' | 'two-factor'
  message: string
  /** Where the next step is, and what its link says. Empty for `role`. */
  href: string
  action: string
}

/** Why a 403 refused, told apart by its code. `returnTo` is the page to come back to. */
export function apiRefusal(data: any, fallback: string, returnTo: string): ApiRefusal {
  const back = `return=${encodeURIComponent(returnTo)}`
  switch (data?.code ?? data?.details?.code) {
    case 'email_not_verified':
      return { reason: 'email', message: 'Verify your email address to continue. Open the link we sent when you signed up.', href: '/email/verify', action: 'Send it again' }
    case 'terms_not_accepted':
      return { reason: 'terms', message: apiMessage(data, fallback), href: `${data.accept_url || '/legal/accept'}?${back}`, action: 'Review and accept the terms' }
    case 'two_factor_required':
      return { reason: 'two-factor', message: apiMessage(data, fallback), href: `${data.enrol_url || '/dashboard/settings/security'}?required=1&${back}`, action: 'Set up two-factor authentication' }
    default:
      return { reason: 'role', message: apiMessage(data, fallback), href: '', action: '' }
  }
}
