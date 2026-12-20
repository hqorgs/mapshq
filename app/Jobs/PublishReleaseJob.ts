import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { sendToOps } from '../Data/BuildReport'
import { publishEverywhere } from '../Data/remoteBox'

export interface PublishReleasePayload {
  release: string
}

/**
 * Take a release live on this host and every regional replica (#41, #42,
 * #99): what `buddy maps:publish --release <id>` does, for a refresh that
 * publishes itself. Fetch, verify,
 * load beside the live release, canary, switch. A release that fails any of
 * it is not switched to, and ops is told why. Runs on the `releases` queue,
 * whose one worker allows the hour a full import and canary take.
 */
export default new Job({
  name: 'PublishReleaseJob',
  description: 'Publish an index release on this host: verify, load, canary, switch',
  queue: 'releases',
  tries: 1,
  timeout: 3 * 60 * 60,

  async handle(payload: PublishReleasePayload) {
    try {
      const { result, rollout } = await publishEverywhere(payload.release, { confirm: true })
      const live = result.confirmed ? 'is live' : 'is the pointer\'s, but the API has not confirmed serving it'
      log.info(`[job] PublishReleaseJob ${payload.release}: ${live}; ${result.documents} documents, canary ${result.canary.rows} queries`)
      await sendToOps({
        subject: `MapsHQ release ${payload.release} ${result.confirmed ? 'is live' : 'switched, not confirmed'}`,
        body: [`Release ${payload.release} ${live}.`, `${result.documents.toLocaleString('en')} documents (${result.load}); canary: ${result.canary.rows} golden queries passed.`, rollout ? `Live on ${rollout.boxes.length} boxes (${rollout.boxes.map(b => b.id).join(', ')}), switched ${(rollout.pointerSkewMs / 1000).toFixed(1)} s apart.` : '', result.previous ? `The release it replaced, ${result.previous}, stays available to buddy maps:rollback.` : ''].filter(Boolean).join('\n\n'),
        data: { release: payload.release, confirmed: result.confirmed, previous: result.previous },
      })
      return result
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`[job] PublishReleaseJob ${payload.release}: ${message}`)
      await sendToOps({
        subject: `MapsHQ release ${payload.release}: publish failed`,
        body: [`Release ${payload.release} was not published:`, message, 'The live release is unchanged. Fix the cause, then run buddy maps:publish --release <id>.'].join('\n\n'),
        data: { release: payload.release, error: message },
      })
      throw error
    }
  },
})
