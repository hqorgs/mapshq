/**
 * Ask for the API edge key store (app/Edge/keyStore.ts, #62) to be published
 * soon, after something it depends on changed: a key, a suspension, a plan,
 * a project's overlay places or the release.
 *
 * Its own module, without the store's imports, so the many paths that call it
 * load nothing they do not need.
 */

/**
 * Queue a publish as a unique job until it starts processing, so a burst of
 * changes queues one run and a change made while a run is underway queues the
 * next. Never throws: the change that asked has already happened, and the
 * scheduled run catches up within five minutes.
 */
export async function queueEdgeKeyPublish(): Promise<void> {
  try {
    const { Jobs } = await import('@stacksjs/queue')
    await Jobs.make('PublishEdgeKeysJob').unique({ until: 'processing', for: 300 }).dispatch()
  }
  catch (error) {
    const { log } = await import('@stacksjs/logging')
    log.warn(`[edge] queueing a key-store publish failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
