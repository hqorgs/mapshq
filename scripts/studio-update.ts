/**
 * Updates an installed build of MapsHQ Studio from this checkout's own feed
 * (#139), pressing the buttons in Settings as a person would: an update signed
 * with a key the app does not trust, one whose file was changed after it was
 * signed, the real one, and a release that was withdrawn. `studio-sign-in.ts`
 * runs it.
 *
 * Both builds need the same DESKTOP_UPDATE_PUBLIC_KEY and the server's address
 * in DESKTOP_UPDATE_FEED_URL. Neither is signed with a Developer ID, so this
 * does not show the updater's check of that, nor that a session outlives an
 * update: macOS takes the two for different apps, and asks the person at the
 * Mac before the new one may read what the old one kept in the Keychain.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import { generateUpdateKeypair, publishDesktopUpdate, releaseRecordKey, storageUpdateStore, updateArtifactKey } from '@stacksjs/desktop-build'
import { launch } from './studio-driver'

export interface UpdateRehearsal {
  older: string
  newer: string
  /** What `buddy desktop:keygen --json` printed. */
  keys: string
  feedUrl: string
  output: string
  email: string
  password: string
}

const NOTES = 'A rehearsal of an update.'

async function run(command: string[]): Promise<string> {
  const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe' })
  const [out, problem] = await Promise.all([child.stdout, child.stderr].map(stream => new Response(stream).text()))
  if (await child.exited !== 0)
    throw new Error(`${command.join(' ')} failed: ${problem || out}`)
  return out!.trim()
}

const versionOf = (app: string): Promise<string> => run(['/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleShortVersionString', join(app, 'Contents/Info.plist')])

export async function rehearseUpdate({ older, newer, keys, feedUrl, output, email, password }: UpdateRehearsal): Promise<void> {
  const { privateKey } = JSON.parse(readFileSync(keys, 'utf8')) as { privateKey: string }
  const [from, to] = [await versionOf(older), await versionOf(newer)]
  const work = mkdtempSync(join(tmpdir(), 'studio-update-'))
  const store = await storageUpdateStore('local')
  const target = { platform: 'darwin', architecture: process.arch }
  const archive = join(work, `MapsHQ-Studio-${to}.zip`)
  const publish = (key: string) => publishDesktopUpdate({ ...target, store, artifact: archive, version: to, sourceRevision: '0'.repeat(40), privateKey: key, notes: NOTES, feedUrl })

  /** A copy of the older build, in a folder of its own that the update can write to. */
  const install = async (name: string): Promise<string> => {
    const app = join(work, name, basename(older))
    await run(['ditto', older, app])
    return app
  }

  try {
    await run(['ditto', '-c', '-k', '--keepParent', newer, archive])

    // Signed by someone else, under the name of the key the app trusts.
    await publish(generateUpdateKeypair().privateKey)
    const app = await install('installed')
    await launch(app, output, 'update', async (studio) => {
      const updater = () => studio.state()?.updater
      const refused = (why: string) => studio.until(`refusal "${why}"`, () => updater()?.state === 'error' && updater()?.error?.includes(why), 60)

      await studio.see('signin-title', 60)
      if (updater()?.currentVersion !== from)
        throw new Error(`The installed app says it is ${updater()?.currentVersion}, not ${from}`)
      await refused('signature verification failed')
      await studio.signIn(email, password)
      await studio.openSettings()
      await studio.picture('update-refused', 'settings')

      // Changed after it was signed: offered, downloaded, and not installed.
      const { url } = await publish(privateKey)
      const key = updateArtifactKey(target, to, basename(url))
      const changed = readFileSync(archive)
      changed[changed.length >> 1]! ^= 0xFF
      await store.write(key, changed)
      await studio.pressLabel('Check Now', 'settings')
      await studio.until(`offer of ${to}`, () => updater()?.state === 'available' && updater()?.version === to)
      await studio.picture('update-available', 'settings')
      await studio.pressLabel('Download and Install', 'settings')
      await refused('checksum mismatch')
      if (await versionOf(app) !== from)
        throw new Error('A changed update replaced the app')

      await publish(privateKey)
      await studio.pressLabel('Check Now', 'settings')
      await studio.pressLabel('Download and Install', 'settings')
      await studio.until('installed update', () => updater()?.state === 'installed', 60)
      await studio.picture('update-installed', 'settings')
      await studio.press('studio-signout')
      await studio.see('signin-title')
      await studio.throughRestart(() => studio.pressLabel('Restart to Update', 'settings'))
      await studio.until(`version ${to}`, () => updater()?.currentVersion === to)
      await studio.see('signin-title', 60)
    })
    if (await versionOf(app) !== to)
      throw new Error(`The installed app is ${await versionOf(app)} after the update, not ${to}`)

    // The record names the disk image the download page offers, which `studio:withdraw` reads to know the release.
    const download = { name: `MapsHQ-Studio-${to}.dmg`, format: 'dmg', url: `https://mapshq.org/rehearsal/${to}.dmg`, sha256: '0'.repeat(64), bytes: 1 }
    await store.write(releaseRecordKey({}), JSON.stringify({ version: to, channel: 'stable', sourceRevision: '0'.repeat(40), publishedAt: new Date().toISOString(), targets: [{ target: `${target.platform}-${target.architecture}`, update: download, downloads: [download] }] }))
    await run(['./buddy', 'studio:withdraw', to])
    await launch(await install('withdrawn'), output, 'withdrawn', async (studio) => {
      const updater = () => studio.state()?.updater
      await studio.until('answer from the feed', () => ['current', 'available', 'error'].includes(updater()?.state ?? ''), 60)
      if (updater()?.state !== 'current')
        throw new Error(`After ${to} was withdrawn, ${from} says ${JSON.stringify(updater())}`)
    })
  }
  finally {
    rmSync(work, { recursive: true, force: true })
  }
}
