/**
 * The index build lifecycle (#19). Every status change goes through
 * `transition`, so the allowed moves are defined in exactly one place.
 */
export const BUILD_STATUSES = ['queued', 'staging', 'normalizing', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded', 'published', 'failed', 'rolled_back'] as const
export type BuildStatus = typeof BUILD_STATUSES[number]

const PIPELINE: BuildStatus[] = ['queued', 'staging', 'normalizing', 'conflating', 'clustering', 'emitting', 'gating', 'uploaded', 'published']

function nextStatuses(status: BuildStatus): readonly BuildStatus[] {
  const i = PIPELINE.indexOf(status)
  const next: BuildStatus[] = []
  if (i >= 0 && i < PIPELINE.length - 1) next.push(PIPELINE[i + 1]!, 'failed')
  // Conflation folds normalization inline, so builds may step directly from staging to conflating.
  if (status === 'staging') next.push('conflating')
  // Multi-country builds emit shards after each country clusters and then cluster the next country.
  if (status === 'emitting') next.push('clustering')
  if (status === 'published') next.push('rolled_back')
  // A failed build resumes from its last completed step (#37), so it may re-enter any running step.
  if (status === 'failed') next.push(...PIPELINE.slice(1, -1))
  return next
}

/** Allowed next statuses. Any running step may fail; only a published build may be rolled back. */
export const TRANSITIONS = {} as Record<BuildStatus, readonly BuildStatus[]>
for (const status of BUILD_STATUSES) TRANSITIONS[status] = nextStatuses(status)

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

/**
 * The statuses a build passes through while its countries are worked on.
 * Country jobs of one build run side by side (#37), each at its own step, so
 * the build's status is the furthest of them: a country still staging does
 * not move a build that another country has taken to clustering back.
 */
export const WORKING_STATUSES: readonly BuildStatus[] = ['staging', 'normalizing', 'conflating', 'clustering', 'emitting']

/**
 * Whether a build keeps the next one from starting: it is queued, waits at the
 * gate, or is being worked on. A working status with a finish time is not
 * work: `maps:sample` leaves its small release at `emitting`, complete, and
 * it would otherwise hold off every later build.
 */
export function holdsBuilder(build: { status: unknown, finishedAt?: unknown }): boolean {
  const status = build.status as BuildStatus
  return status === 'queued' || status === 'gating' || (WORKING_STATUSES.includes(status) && !build.finishedAt)
}

/** Whether `status` is a working status `current` has already passed. */
export function alreadyPassed(current: BuildStatus, status: BuildStatus): boolean {
  return WORKING_STATUSES.includes(current) && WORKING_STATUSES.includes(status) && PIPELINE.indexOf(current) > PIPELINE.indexOf(status)
}

export function isTerminal(status: BuildStatus): boolean {
  return status === 'rolled_back'
}
