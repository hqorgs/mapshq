/**
 * Signs in to a real build of MapsHQ Studio, against this checkout's own server
 * (#227): a wrong password, the right one, then a relaunch that must still be
 * signed in with the theme picked before it, a search in the playground (#135)
 * and its use on the overview (#211),
 * and signing out. On the way it keeps a picture of each screen in light and
 * dark (#225). Given an older build and the update key both builds trust, it
 * updates that one (#139, studio-update.ts). Last, it opens Quick Geocode by its
 * hotkey (#136). `.github/workflows/desktop.yml` runs it on a Mac.
 *
 * Build the app first, for the same address and with Craft's test driver in it:
 *
 *   APP_URL=http://localhost:3977 DESKTOP_TEST_DRIVER=1 ./buddy build:desktop
 *   APP_URL=http://localhost:3977 bun scripts/studio-sign-in.ts <MapsHQ Studio.app> <output directory> [<older app> <key pair file>]
 *
 * The database must be migrated and empty: the development account's password
 * is only known to the run that creates it.
 */
import type { Studio } from './studio-driver'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { localBase, startLocalServer } from './local-server'
import { launch } from './studio-driver'
import { rehearseUpdate } from './studio-update'

/** A dark theme that is not Studio's default, to see that a choice survives a relaunch. */
const THEME = 'ink-meridian'
/** The menu-bar popover's window, as Craft names a status item's. */
const QUICK_GEOCODE = 'statusItem:quick-geocode'
/**
 * How long suggestions may take after the last letter, in ms: the playground's
 * pause for typing (150), the API's budget (120), up to 150 until this script
 * sees the list, and the rest for a busy CI machine that also runs the API.
 * The first build to be timed took 520.
 */
const SUGGESTIONS_WITHIN = 1000

const [appArg, outputArg, olderArg, keysArg] = process.argv.slice(2)
if (!appArg || !outputArg || Boolean(olderArg) !== Boolean(keysArg))
  throw new Error('Usage: bun scripts/studio-sign-in.ts <MapsHQ Studio.app> <output directory> [<older app> <key pair file>]')
const base = localBase()
const app = resolve(appArg)
const output = resolve(outputArg)
mkdirSync(output, { recursive: true })

/** Real key presses, to whatever app is in front: the driver's own go straight to a control. */
async function systemEvents(script: string): Promise<void> {
  const child = Bun.spawn(['osascript', '-e', script], { stdout: 'ignore', stderr: 'pipe' })
  const problem = await new Response(child.stderr).text()
  if (await child.exited !== 0)
    throw new Error(`osascript could not run ${script}: ${problem.trim()}`)
}

/**
 * Cmd+Shift+Space while Finder is in front opens the popover ready to type in,
 * Enter picks a suggestion, and Escape closes it (#136).
 */
async function quickGeocode(studio: Studio): Promise<void> {
  await systemEvents('tell application "Finder" to activate')
  await Bun.sleep(1000)
  await systemEvents('tell application "System Events" to key code 49 using {command down, shift down}')
  await studio.until('Quick Geocode popover', () => studio.popover)
  await studio.see('qg-search', 30, QUICK_GEOCODE)
  await systemEvents('tell application "System Events" to keystroke "hauptstr 12"')
  await studio.until('typed text in the popover', () => studio.node('qg-search', QUICK_GEOCODE)?.value === 'hauptstr 12')
  // The list is a window of its own, which the driver does not see: time for its answer.
  await Bun.sleep(3000)
  await systemEvents('tell application "System Events" to key code 125')
  await systemEvents('tell application "System Events" to key code 36')
  const { value } = await studio.see('qg-result-address', 15, QUICK_GEOCODE)
  if (!String(value).startsWith('Hauptstraße 12'))
    throw new Error(`Enter picked "${value}" for "hauptstr 12"`)
  await studio.picture('quick-geocode', QUICK_GEOCODE)
  await systemEvents('tell application "System Events" to key code 53')
  await studio.until('popover closed by Escape', () => !studio.popover)
}

/** Typing in the playground lists suggestions under the field, and Enter takes one: its details, and the map there (#135). */
async function searchPlayground(studio: Studio): Promise<void> {
  await systemEvents('tell application "System Events" to set frontmost of (first process whose name is "MapsHQ Studio") to true')
  // A key puts the focus in the field, as a click does; Escape changes nothing there.
  await studio.act({ action: 'key', target: 'playground-search', value: 'escape' })
  await systemEvents('tell application "System Events" to keystroke "hauptstr 12"')
  await studio.until('typed text in the playground', () => studio.node('playground-search')?.value === 'hauptstr 12')
  const typed = performance.now()
  await studio.until('ranked results', () => studio.window()?.nodes.some(n => n.visible && n.id.startsWith('rank-')))
  const waited = Math.round(performance.now() - typed)
  console.log(`suggestions ${waited} ms after the last letter`)
  if (waited > SUGGESTIONS_WITHIN)
    throw new Error(`The suggestions took ${waited} ms; ${SUGGESTIONS_WITHIN} is the limit`)
  Bun.spawnSync(['screencapture', '-x', join(output, 'playground-suggestions-screen.png')])
  await systemEvents('tell application "System Events" to key code 125')
  await systemEvents('tell application "System Events" to key code 36')
  const { value } = await studio.see('playground-selected-label', 15)
  if (!String(value).startsWith('Hauptstraße 12'))
    throw new Error(`Enter picked "${value}" in the playground for "hauptstr 12"`)
  // The map flies there and loads what it shows.
  await Bun.sleep(5000)
  // Markers are views of the map's own, which only a picture of the screen has.
  Bun.spawnSync(['screencapture', '-x', join(output, 'playground-result-screen.png')])
  await studio.picture('playground-result')
}

/** The search and the place picked from it are one session on the overview (#135), which draws its charts from them (#211). */
async function seeUsage(studio: Studio): Promise<void> {
  await studio.press('nav-overview')
  await studio.see('overview-title')
  // The API writes its counts every few seconds.
  for (let attempt = 0; attempt < 12 && !studio.node('overview-ready'); attempt++) {
    await Bun.sleep(3000)
    if (!studio.node('overview-ready'))
      await studio.press('overview-refresh')
  }
  const { value } = await studio.see('stat-sessions')
  if (value !== '1')
    throw new Error(`One search and its result counted as ${value} sessions`)
  await studio.picture('overview-usage')
}

const server = await startLocalServer(base, output)
try {
  const { email, password } = await server.createAccount()

  await launch(app, output, 'sign-in', async (studio) => {
    await studio.see('signin-title', 60)
    await studio.picture('sign-in')

    await studio.type('signin-email', email)
    await studio.type('signin-password', 'not-the-password')
    await studio.press('signin-submit')
    const { value } = await studio.see('signin-error')
    if (value !== 'Invalid email or password.')
      throw new Error(`A wrong password answered "${value}"`)

    await studio.signIn(email, password)

    await studio.openSettings()
    if (studio.node('dark-theme', 'settings')?.value === THEME)
      throw new Error(`${THEME} is the default dark theme now; pick another one here`)
    await studio.picture('settings', 'settings')
    await studio.act({ action: 'pick', window: 'settings', target: 'dark-theme', value: THEME })
    await studio.picture('overview-other-dark-theme')
  })

  await launch(app, output, 'relaunch', async (studio) => {
    await studio.see('overview-title', 60)
    await studio.until('usage', () => studio.node('overview-ready') ?? studio.node('overview-empty'))
    if (studio.node('signin-title'))
      throw new Error('A relaunch asked to sign in again')
    await studio.picture('overview')
    await studio.press('nav-keys')
    await studio.see('keys-title')
    await studio.until('keys', () => !studio.node('keys-loading'))
    await studio.picture('keys')
    await studio.press('nav-playground')
    await studio.see('playground-title')
    // Our own tiles, not the system's map.
    if (server.tilesFetched() !== undefined)
      await studio.until('tiles for the playground map', () => (server.tilesFetched() ?? 0) > 0)
    await studio.picture('playground')
    await searchPlayground(studio)
    await seeUsage(studio)

    await studio.openSettings()
    const { value } = await studio.see('dark-theme', 30, 'settings')
    if (value !== THEME)
      throw new Error(`The dark theme picked before the relaunch is gone: ${value}`)

    await studio.press('studio-signout')
    await studio.see('signin-title')
  })

  await launch(app, output, 'signed-out', async (studio) => {
    await studio.see('signin-title', 60)
  })

  if (olderArg && keysArg)
    await rehearseUpdate({ older: resolve(olderArg), newer: app, keys: resolve(keysArg), feedUrl: new URL('/api/updates', base).href, output, email, password })

  await launch(app, output, 'quick-geocode', async (studio) => {
    await studio.see('signin-title', 60)
    await studio.signIn(email, password)
    await quickGeocode(studio)
  })
}
finally {
  server.stop()
}
