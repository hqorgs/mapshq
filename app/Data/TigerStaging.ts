import type { loadBuild } from './BuildProgress'
import type { TigerLayer } from './sources/tiger'
import type { TigerDownloads } from './TigerDownload'
import { rmSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { path } from '@stacksjs/path'
import { assertNotCancelled, buildConfig, buildDir, reportProgress } from './BuildProgress'
import { attachSourceReleases } from './Orchestration'
import { tigerCacheDir, tigerFileUnit } from './sources/tiger'
import { downloadTigerLayer } from './TigerDownload'
import { currentTigerRanges, stageTigerRanges, tigerDir } from './TigerRanges'
import { tigerSourceRelease } from './TigerRelease'

/**
 * A layer's files of the build's TIGER/Line vintage, for every state, with
 * the releases they come from recorded on the build. Kept between builds.
 */
export async function fetchTigerLayer(buildId: number, layer: TigerLayer, onProgress?: (done: number, total: number) => void): Promise<{ vintage: string, files: TigerDownloads['files'] }> {
  const vintage = buildConfig().tigerVintage
  await attachSourceReleases(buildId, [await tigerSourceRelease(vintage)])
  const root = buildConfig().dir
  const downloads = await downloadTigerLayer({
    vintage,
    layer,
    states: [],
    dir: tigerCacheDir(root.startsWith('/') ? root : path.projectPath(root), vintage, layer),
    ...(onProgress ? { onProgress } : {}),
  })
  for (const file of downloads.older)
    log.warn(`TIGER ${vintage}: the server refuses ${tigerFileUnit(layer, file.code)}, so its ${file.vintage} file is used`)
  await attachSourceReleases(buildId, await Promise.all([...new Set(downloads.older.map(file => file.vintage))].map(tigerSourceRelease)))
  return { vintage, files: downloads.files }
}

/**
 * Stages the build's address ranges unless ranges of the same vintage are
 * there, and returns the vintage. Two steps need them: finding the streets no
 * address names (#270), before conflation, and joining ranges to streets
 * (#28), after clustering.
 */
export async function ensureStagedRanges(build: ReturnType<typeof loadBuild>, country: string, percent: number): Promise<string> {
  const id = build.id as number
  const dir = buildDir(build.release as string)
  const vintage = buildConfig().tigerVintage
  await attachSourceReleases(id, [await tigerSourceRelease(vintage)])
  if ((await currentTigerRanges(dir, vintage)).staged)
    return vintage
  rmSync(tigerDir(dir), { recursive: true, force: true })
  const { files } = await fetchTigerLayer(id, 'ADDRFEAT', (done, total) => reportProgress(id, percent, `ranges ${country}: ${done} of ${total} county files`))
  assertNotCancelled(id)
  await stageTigerRanges({
    buildDir: dir,
    vintage,
    files: files.map(file => ({ county: file.code, path: file.path })),
    onProgress: (_fraction, message) => reportProgress(id, percent + 4, `ranges ${country}: ${message}`),
  })
  return vintage
}
