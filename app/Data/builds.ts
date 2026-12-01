import IndexBuild from '../Models/IndexBuild'

/** The most recently published build, or undefined when none has been published (#19). */
export async function latestPublishedBuild() {
  return IndexBuild.where('status', 'published').orderBy('finished_at', 'desc').first()
}

/** The published build before the latest one: the rollback target and the gate's comparison baseline (#40). */
export async function previousPublishedBuild() {
  const rows = await IndexBuild.where('status', 'published').orderBy('finished_at', 'desc').limit(2).get()
  return rows[1]
}
