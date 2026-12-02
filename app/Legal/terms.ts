/**
 * Terms of service acceptance (#87).
 *
 * A team records the `legal.termsVersion` (config/mapshq.ts) it accepted and
 * when. Signup records it when the team is created; raising the version makes
 * every team accept again, which EnsureTermsAccepted enforces on signed-in
 * requests. The columns are not fillable, so only this module writes them.
 */

import { config } from '@stacksjs/config'
import Team from '../Models/Team'

export interface TermsStatus {
  /** The version currently in force. */
  current: string
  /** The version the team last accepted, or null if it never has. */
  accepted: string | null
  /** When it accepted, as stored. */
  acceptedAt: string | null
  /** Whether the team must accept `current` before it may continue. */
  required: boolean
}

/** The terms version currently in force. */
export function currentTermsVersion(): string {
  return config.mapshq.legal.termsVersion
}

/** Whether a team that accepted `accepted` must accept the current version. */
export function termsAcceptanceRequired(accepted: string | null | undefined): boolean {
  return (accepted ?? '') !== currentTermsVersion()
}

/** The two columns, as a row or a model instance spells them. */
export interface TeamTermsColumns {
  terms_version?: string | null
  terms_accepted_at?: string | Date | null
  termsVersion?: string | null
  termsAcceptedAt?: string | Date | null
}

/** A team's acceptance status. */
export function termsStatus(team: TeamTermsColumns): TermsStatus {
  const accepted = team.terms_version ?? team.termsVersion ?? null
  const at = team.terms_accepted_at ?? team.termsAcceptedAt ?? null
  const acceptedAt = at ? new Date(at).toISOString() : null
  return { current: currentTermsVersion(), accepted, acceptedAt, required: termsAcceptanceRequired(accepted) }
}

/**
 * Record that a team accepted the current terms, now.
 *
 * `version` is what the person was shown. It must be the current version: a
 * form rendered before the version was raised cannot accept the new text.
 */
export async function recordTermsAcceptance(teamId: number, version: string, at: Date = new Date()): Promise<TermsStatus> {
  if (version !== currentTermsVersion())
    throw new TermsVersionMismatch(version, currentTermsVersion())
  await Team.forceUpdate(teamId, { termsVersion: version, termsAcceptedAt: at.toISOString() })
  return { current: version, accepted: version, acceptedAt: at.toISOString(), required: false }
}

export class TermsVersionMismatch extends Error {
  readonly status = 409
  constructor(readonly offered: string, readonly current: string) {
    super(`The terms changed while this page was open: version ${current} is now in force, not ${offered}. Reload and review them again.`)
  }
}
