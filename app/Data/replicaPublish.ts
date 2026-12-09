/**
 * Multi-box release rollout coordinator (#99, extending #41).
 *
 * Ensures a release is downloaded, verified, and imported into Tier 1 on every
 * serving box (primary `us-east-1` + regional replicas like `eu-central-1`)
 * BEFORE any box flips its release pointer. Pointers then flip sequentially
 * within a documented consistency window (`MAX_POINTER_SKEW_MS`, 60 s). If
 * any box fails to activate or fails its post-flip health check, already-flipped
 * boxes are rolled back to their previous release.
 */

export const MAX_POINTER_SKEW_MS = 60_000

export interface ReplicaBox {
  id: string
  region: string
  /** Downloads, verifies, and imports the release into Tier 1 without flipping the pointer. */
  prepare: (release: string) => Promise<void>
  /** Flips the release pointer atomically and runs readiness verification. */
  activate: (release: string) => Promise<void>
  /** Restores the previous release pointer if a sibling box failed during activation. */
  rollback: (previousRelease: string) => Promise<void>
}

export interface MultiBoxRolloutResult {
  release: string
  ok: boolean
  rolledBack: boolean
  /** Wall-clock elapsed time between the first and last box pointer flip. */
  pointerSkewMs: number
  withinConsistencyWindow: boolean
  boxes: Array<{
    id: string
    region: string
    prepared: boolean
    activated: boolean
    error?: string
  }>
}

/**
 * Two-phase release rollout across primary + regional replica boxes:
 *  Phase 1 (prepare): load & canary on all boxes in parallel. Any failure aborts with zero flips.
 *  Phase 2 (activate): flip pointers sequentially; rollback already-flipped boxes on failure.
 */
export async function publishToReplicas(
  boxes: readonly ReplicaBox[],
  release: string,
  previousRelease: string | null,
  options: { now?: () => number, maxSkewMs?: number } = {},
): Promise<MultiBoxRolloutResult> {
  const now = options.now ?? (() => Date.now())
  const maxSkewMs = options.maxSkewMs ?? MAX_POINTER_SKEW_MS
  const states = boxes.map(b => ({
    id: b.id,
    region: b.region,
    prepared: false,
    activated: false,
    error: undefined as string | undefined,
  }))

  // Phase 1: Prepare every box before flipping any pointer.
  await Promise.all(
    boxes.map(async (box, idx) => {
      try {
        await box.prepare(release)
        states[idx]!.prepared = true
      }
      catch (err) {
        states[idx]!.error = err instanceof Error ? err.message : String(err)
      }
    }),
  )

  if (states.some(s => !s.prepared)) {
    return {
      release,
      ok: false,
      rolledBack: false,
      pointerSkewMs: 0,
      withinConsistencyWindow: true,
      boxes: states,
    }
  }

  // Phase 2: Flip pointers sequentially and measure skew across boxes.
  const flipped: ReplicaBox[] = []
  let firstFlipAt: number | null = null
  let lastFlipAt = 0
  let failed = false

  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i]!
    try {
      await box.activate(release)
      const ts = now()
      if (firstFlipAt === null)
        firstFlipAt = ts
      lastFlipAt = ts
      states[i]!.activated = true
      flipped.push(box)
    }
    catch (err) {
      states[i]!.error = err instanceof Error ? err.message : String(err)
      failed = true
      break
    }
  }

  let rolledBack = false
  if (failed && previousRelease && flipped.length > 0) {
    await Promise.all(flipped.map(b => b.rollback(previousRelease).catch(() => {})))
    rolledBack = true
  }

  const pointerSkewMs = firstFlipAt === null ? 0 : Math.max(0, lastFlipAt - firstFlipAt)
  return {
    release,
    ok: !failed,
    rolledBack,
    pointerSkewMs,
    withinConsistencyWindow: pointerSkewMs <= maxSkewMs,
    boxes: states,
  }
}
