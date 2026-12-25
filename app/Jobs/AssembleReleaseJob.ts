import type { OptionalPart } from '../Data/Assemble'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { assembleRelease } from '../Data/Assemble'
import { enterStatus, failBuild, isCancelled, loadBuild, parseSteps } from '../Data/BuildProgress'
import { reportBuild } from '../Data/BuildReport'
import { MANIFEST_FILE } from '../Data/Manifest'
import { pendingCountries, unfinishedSummary } from '../Data/Orchestration'
import { releaseDir } from '../Search/release'
import GateReleaseJob from './GateReleaseJob'

export interface AssembleReleasePayload {
  indexBuildId: number
  /** Every country of the build, not only those the last run worked on. */
  countries: string[]
  overture: string
  without?: OptionalPart[]
  /** Passed on to the release gate (GateReleaseJob). */
  gate?: { override?: string, golden?: boolean, coverage?: boolean, upload?: boolean }
}

/**
 * The end of an orchestrated build (#37), run as the `finally` handler of
 * the countries' batch, so it fires once every country has finished or
 * failed, even when the process that dispatched the batch is gone. When a
 * country is unfinished the build is left `failed`, naming each one; the
 * finished countries' outputs stay, and `maps:build --resume` redoes only the
 * rest. Otherwise it assembles the release directory and hands it to the
 * release gate; a release assembled and gated before, but kept local, is
 * gated again as it is.
 */
export default new Job({
  name: 'AssembleReleaseJob',
  description: 'Assemble a build\'s release once every country is done, then gate it',
  queue: 'builds',
  tries: 1,
  timeout: 8 * 60 * 60,

  async handle(payload: AssembleReleasePayload) {
    const build = loadBuild(payload.indexBuildId)
    if (isCancelled(payload.indexBuildId)) {
      // Staff cancelled it (#126): the cancel already failed the build and reported it.
      log.warn(`[job] AssembleReleaseJob ${build.release}: cancelled; not assembled`)
      return
    }
    const countries = payload.countries.map(c => c.toUpperCase())
    const steps = parseSteps(build.steps)
    const pending = pendingCountries(steps, countries)
    if (pending.length) {
      const last = build.error ? ` Last error: ${String(build.error)}` : ''
      const message = `${pending.length} of ${countries.length} countries did not finish: ${unfinishedSummary(steps, countries).join(', ')}. Run buddy maps:build --release ${build.release} --resume to finish them.${last}`
      await failBuild(build, new Error(message))
      log.error(`[job] AssembleReleaseJob ${build.release}: ${message}`)
      await reportBuild(payload.indexBuildId)
      return
    }

    // Assembled and gated before, but kept local (upload off, or no bucket yet): gate that release again.
    if (build.status === 'gating' && existsSync(join(releaseDir(String(build.release)), MANIFEST_FILE))) {
      log.info(`[job] AssembleReleaseJob ${build.release}: already assembled; gating it again`)
      await GateReleaseJob.dispatch({ indexBuildId: payload.indexBuildId, countries, ...payload.gate })
      return
    }

    try {
      await enterStatus(build, 'emitting')
      const result = await assembleRelease(payload.indexBuildId, { countries, overture: payload.overture, without: payload.without })
      const redirects = result.redirects ? `; redirects from ${result.redirects.previous}: ${result.redirects.kept.toLocaleString()} kept, ${(result.redirects.moved - result.redirects.corrected).toLocaleString()} merged, ${result.redirects.corrected.toLocaleString()} under a corrected town or name, ${result.redirects.gone.toLocaleString()} removed` : '; first release, no redirects'
      log.info(`[job] AssembleReleaseJob ${build.release}: ${result.dir} with shards ${result.shards.join(', ')}${result.parts.length ? `, ${result.parts.join(', ')}` : ''}${payload.without?.length ? ` (without ${payload.without.join(', ')})` : ''}${redirects}`)
    }
    catch (error) {
      await failBuild(loadBuild(payload.indexBuildId), error)
      await reportBuild(payload.indexBuildId)
      throw error
    }

    await GateReleaseJob.dispatch({ indexBuildId: payload.indexBuildId, countries, ...payload.gate })
  },
})
