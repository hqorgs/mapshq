/**
 * Signs in to a real build of MapsHQ Studio, against this checkout's own server
 * (#227): a wrong password, the right one, then a relaunch that must still be
 * signed in with the theme picked before it, and signing out. On the way it
 * keeps a picture of each screen in light and dark (#225), and opens Quick
 * Geocode by its hotkey (#136). `.github/workflows/desktop.yml` runs it on a Mac.
 *
 * Build the app first, for the same address and with Craft's test driver in it:
 *
 *   APP_URL=http://localhost:3977 DESKTOP_TEST_DRIVER=1 ./buddy build:desktop
 *   APP_URL=http://localhost:3977 bun scripts/studio-sign-in.ts <MapsHQ Studio.app> <output directory>
 *
 * The database must be migrated and empty: the development account's password
 * is only known to the run that creates it.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { localBase, startLocalServer } from './local-server'

interface Node { id: string, visible: boolean, value?: unknown, label?: string }
interface AppWindow { name: string, route: string, errors: unknown[], nodes: Node[] }
interface AppState { appearance: string, windows: AppWindow[], statusItems: Array<{ id: string, shown: boolean }> }

/** A dark theme that is not Studio's default, to see that a choice survives a relaunch. */
const THEME = 'ink-meridian'
/** The menu-bar popover's window, as Craft names a status item's. */
const QUICK_GEOCODE = 'statusItem:quick-geocode'

const [appArg, outputArg] = process.argv.slice(2)
if (!appArg || !outputArg)
  throw new Error('Usage: bun scripts/studio-sign-in.ts <MapsHQ Studio.app> <output directory>')
const base = localBase()
const output = resolve(outputArg)
const binaries = join(resolve(appArg), 'Contents/MacOS')
const executable = join(binaries, readdirSync(binaries)[0]!)
mkdirSync(output, { recursive: true })

/** One launch of the app. Its folder holds what was typed, so it is removed when the app closes. */
class Studio {
  private readonly dir = mkdtempSync(join(tmpdir(), 'studio-driver-'))
  private readonly child: Bun.Subprocess
  private actions = 0

  constructor(launch: string) {
    const log = Bun.file(join(output, `${launch}.log`))
    this.child = Bun.spawn([executable, '--test-dir', this.dir], { stdout: log, stderr: log })
  }

  state(): AppState | undefined {
    try {
      return JSON.parse(readFileSync(join(this.dir, 'state.json'), 'utf8')) as AppState
    }
    catch {
      // Not written yet.
      return undefined
    }
  }

  window(name = 'main'): AppWindow | undefined {
    return this.state()?.windows.find(w => w.name === name)
  }

  /** Whether the menu-bar popover is open. */
  get popover(): boolean {
    return this.state()?.statusItems.some(item => item.id === 'quick-geocode' && item.shown) ?? false
  }

  node(id: string, window = 'main'): Node | undefined {
    return this.window(window)?.nodes.find(n => n.id === id && n.visible)
  }

  async until<T>(what: string, check: () => T | undefined | false, seconds = 30): Promise<T> {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await Bun.sleep(100)) {
      if (this.child.exitCode !== null)
        throw new Error(`Studio stopped with ${this.child.exitCode} while waiting for ${what}`)
      const found = check()
      if (found)
        return found
    }
    const open = this.window()
    const shown = open?.nodes.filter(n => n.visible && !n.id.startsWith('craft-')).map(n => n.id)
    throw new Error(`No ${what} after ${seconds} seconds. Screen ${open?.route}: ${shown?.join(', ')}. Errors: ${JSON.stringify(open?.errors ?? [])}`)
  }

  see(id: string, seconds?: number, window?: string): Promise<Node> {
    return this.until(id, () => this.node(id, window), seconds)
  }

  async act(action: Record<string, unknown>): Promise<Record<string, unknown>> {
    const name = `${++this.actions}.json`
    // Renamed into place: the app reads the folder many times a second.
    writeFileSync(join(this.dir, `draft-${name}`), JSON.stringify(action))
    renameSync(join(this.dir, `draft-${name}`), join(this.dir, `action-${name}`))
    const answer = await this.until(`answer to ${action.action} ${action.target ?? ''}`, () => {
      try {
        return JSON.parse(readFileSync(join(this.dir, `result-${name}`), 'utf8')) as Record<string, unknown>
      }
      catch {
        return undefined
      }
    }, 15)
    if (!answer.ok)
      throw new Error(`${action.action} ${action.target ?? ''} was refused: ${answer.error}`)
    return answer
  }

  async type(target: string, text: string): Promise<void> {
    await this.see(target)
    await this.act({ action: 'type', target, text })
  }

  async press(target: string): Promise<void> {
    await this.see(target)
    await this.act({ action: 'press', target })
  }

  /** The Settings window, on its first pane. */
  async openSettings(): Promise<void> {
    await this.press('nav-settings')
    await this.see('dark-theme', 30, 'settings')
  }

  async picture(name: string, window = 'main'): Promise<void> {
    await this.until('end of the launch animation', () => !this.node('launch-intro'))
    for (const value of ['light', 'dark']) {
      await this.act({ action: 'appearance', value })
      // The theme follows in the screen's own script, then the views redraw.
      await Bun.sleep(1000)
      const { path } = await this.act({ action: 'screenshot', window })
      copyFileSync(String(path), join(output, `${name}-${value}.png`))
    }
    await this.act({ action: 'appearance', value: 'light' })
  }

  async quit(): Promise<void> {
    try {
      const errors = this.window()?.errors ?? []
      if (errors.length)
        throw new Error(`The screen reported errors: ${JSON.stringify(errors)}`)
      await this.act({ action: 'quit' }).catch(() => undefined)
      await Promise.race([this.child.exited, Bun.sleep(10_000)])
    }
    finally {
      this.close()
    }
  }

  close(): void {
    if (this.child.exitCode === null)
      this.child.kill('SIGKILL')
    rmSync(this.dir, { recursive: true, force: true })
  }
}

/** Runs `steps` in a fresh launch; when one fails, a last picture says where it was. */
async function launch(name: string, steps: (studio: Studio) => Promise<void>): Promise<void> {
  const studio = new Studio(name)
  try {
    await steps(studio)
    await studio.quit()
    process.stdout.write(`${name}: passed\n`)
  }
  catch (error) {
    await studio.picture(`failed-${name}`).catch(() => undefined)
    throw error
  }
  finally {
    studio.close()
  }
}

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

const server = await startLocalServer(base, output)
try {
  const { email, password } = await server.createAccount()

  await launch('sign-in', async (studio) => {
    await studio.see('signin-title', 60)
    await studio.picture('sign-in')

    await studio.type('signin-email', email)
    await studio.type('signin-password', 'not-the-password')
    await studio.press('signin-submit')
    const { value } = await studio.see('signin-error')
    if (value !== 'Invalid email or password.')
      throw new Error(`A wrong password answered "${value}"`)

    await studio.type('signin-password', password)
    await studio.press('signin-submit')
    await studio.see('overview-title')
    await studio.until('account in the title', () => studio.node('studio-account')?.value === email)

    await studio.openSettings()
    if (studio.node('dark-theme', 'settings')?.value === THEME)
      throw new Error(`${THEME} is the default dark theme now; pick another one here`)
    await studio.picture('settings', 'settings')
    await studio.act({ action: 'pick', window: 'settings', target: 'dark-theme', value: THEME })
    await studio.picture('overview-other-dark-theme')
  })

  await launch('relaunch', async (studio) => {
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
    await studio.picture('playground')

    await studio.openSettings()
    const { value } = await studio.see('dark-theme', 30, 'settings')
    if (value !== THEME)
      throw new Error(`The dark theme picked before the relaunch is gone: ${value}`)

    await quickGeocode(studio)

    await studio.press('studio-signout')
    await studio.see('signin-title')
  })

  await launch('signed-out', async (studio) => {
    await studio.see('signin-title', 60)
  })
}
finally {
  server.stop()
}
