/**
 * What a build that failed had finished (#457). A full build takes hours on a
 * rented machine whose disk is gone with it, so one that fails in its last step
 * would start from nothing. Its build folder and database go to the bucket, as
 * `jobs/unfinished/<release>/`, and are deleted with everything else under `jobs/`.
 *
 * Every step of a country skips itself when its output is current, by its code
 * version and what it was made from. So a build in the restored folder redoes
 * only what is missing or was made by older code.
 */

import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { config } from '@stacksjs/config'
import { ArtifactError, artifactDisk, downloadVerified, putVerified } from './Artifacts'
import { buildDir } from './BuildProgress'
import { hashFile } from './Manifest'

export interface KeptFile { path: string, bytes: number, sha256: string }

export interface KeptBuild {
  release: string
  /** The commit that made it. */
  commit: string | null
  keptAt: string
  files: KeptFile[]
}

/** Written last: a kept build without it is an upload that did not end. */
const LIST_FILE = 'kept.json'
const DATABASE_FILE = 'builder.sqlite'
/** Files on their way at once. */
const AT_ONCE = 4

const keyOf = (release: string, file: string): string => `${config.mapshq.artifacts.unfinishedPrefix}/${release}/${file}`

async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await work(item)
  }))
}

/** The files of a build folder, the smallest first, without half-written ones. */
function filesOf(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && !/\.(?:part|tmp|partial)$/.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name))
    .sort((a, b) => statSync(a).size - statSync(b).size || (a < b ? -1 : 1))
}

export interface KeepOptions {
  /** The builder's SQLite database: which countries are done, and from which source releases. */
  database: string
  commit?: string | null
  onFile?: (file: KeptFile) => void
}

/** Uploads a build's folder and database. */
export async function keepBuild(release: string, options: KeepOptions): Promise<KeptBuild> {
  const dir = buildDir(release)
  if (!existsSync(dir))
    throw new ArtifactError(`build ${release} has no folder at ${dir}`)
  const disk = artifactDisk()
  const files: KeptFile[] = []
  const put = async (file: string, path: string): Promise<void> => {
    const { sha256 } = await hashFile(file)
    await putVerified(disk, keyOf(release, path), Bun.file(file).stream(), sha256)
    const kept = { path, bytes: statSync(file).size, sha256 }
    files.push(kept)
    options.onFile?.(kept)
  }
  // An earlier try's list must not vouch for files that are being replaced.
  if (await disk.fileExists(keyOf(release, LIST_FILE)))
    await disk.deleteFile(keyOf(release, LIST_FILE))
  // One consistent file, whatever the database still has in its journal.
  const copy = `${options.database}.kept`
  rmSync(copy, { force: true })
  const db = new Database(options.database)
  try {
    db.run('VACUUM INTO ?', [copy])
  }
  finally {
    db.close()
  }
  try {
    await put(copy, DATABASE_FILE)
  }
  finally {
    rmSync(copy, { force: true })
  }
  await each(filesOf(dir), file => put(file, join('build', relative(dir, file))))
  const kept: KeptBuild = { release, commit: options.commit ?? null, keptAt: new Date().toISOString(), files: files.sort((a, b) => a.path < b.path ? -1 : 1) }
  await disk.write(keyOf(release, LIST_FILE), `${JSON.stringify(kept, null, 2)}\n`)
  return kept
}

/** Puts a kept build back: its folder, and its database at `database`. */
export async function restoreBuild(release: string, options: { database: string, onFile?: (file: KeptFile) => void }): Promise<KeptBuild> {
  const disk = artifactDisk()
  if (!await disk.fileExists(keyOf(release, LIST_FILE)))
    throw new ArtifactError(`nothing is kept of build ${release}: no ${keyOf(release, LIST_FILE)}`)
  const kept = JSON.parse(await disk.readToString(keyOf(release, LIST_FILE))) as KeptBuild
  const dir = buildDir(release)
  // The journal of a database that was there before is not this one's.
  for (const journal of ['-wal', '-shm']) rmSync(options.database + journal, { force: true })
  await each(kept.files, async (file) => {
    const to = file.path === DATABASE_FILE ? options.database : join(dir, relative('build', file.path))
    if (file.path !== DATABASE_FILE && relative(dir, to).startsWith('..'))
      throw new ArtifactError(`${file.path} is outside the build folder`)
    mkdirSync(dirname(to), { recursive: true })
    await downloadVerified(disk, keyOf(release, file.path), to, file.sha256, 'the list says')
    options.onFile?.(file)
  })
  return kept
}
