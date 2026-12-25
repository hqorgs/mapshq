/**
 * What the serving host's own database says of a release that was live there
 * (#41). A published release misses some of the queries pinned since it was
 * built, and `maps:publish` lets it back in because its build is on record as
 * published. A rented machine starts without that record, so its publishes
 * were refused after the whole import.
 */
import IndexBuild from '../../Models/IndexBuild'

/** Put `release`, taken from the published ones, on this machine's record as having been live. */
export async function recordServedBefore(release: string): Promise<void> {
  const build = await IndexBuild.where('release', release).first()
  if (build)
    await build.update({ status: 'published' })
  else
    await IndexBuild.create({ release, status: 'published', trigger: 'manual' })
}
