/**
 * The index build lifecycle (#19). Every status change goes through
 * `transition`, so the allowed moves are defined in exactly one place.
 */
export const BUILD_STATUSES = ['queued', 'staging', 'normalizing', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded', 'published', 'failed', 'rolled_back'] as const
export type BuildStatus = typeof BUILD_STATUSES[number]

const PIPELINE: BuildStatus[] = ['queued', 'staging', 'normalizing', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded', 'published']

/** Allowed next statuses. Any running step may fail; only a published build may be rolled back. */
export const TRANSITIONS: Record<BuildStatus, readonly BuildStatus[]> = Object.fromEntries(
  BUILD_STATUSES.map((status) => {
    const i = PIPELINE.indexOf(status)
    const next: BuildStatus[] = []
    if (i >= 0 && i < PIPELINE.length - 1) next.push(PIPELINE[i + 1], 'failed')
    if (status === 'published') next.push('rolled_back')
    // A failed build resumes from its last completed step (#37), so it may re-enter any running step.
    if (status === 'failed') next.push(...PIPELINE.slice(1, -1))
    return [status, next]
  }),
) as Record<BuildStatus, readonly BuildStatus[]>

export class InvalidBuildTransition extends Error {
  constructor(readonly from: BuildStatus, readonly to: BuildStatus) {
    super(`Index build cannot move from ${from} to ${to}`)
    this.name = 'InvalidBuildTransition'
  }
}

export function canTransition(from: BuildStatus, to: BuildStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

/** Returns `to`, or throws when the move is not allowed. */
export function transition(from: BuildStatus, to: BuildStatus): BuildStatus {
  if (!canTransition(from, to)) throw new InvalidBuildTransition(from, to)
  return to
}

export function isTerminal(status: BuildStatus): boolean {
  return status === 'rolled_back'
}
