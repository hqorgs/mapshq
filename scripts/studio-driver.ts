/**
 * Drives a real build of MapsHQ Studio through Craft's test driver, for the
 * scripts that check it on a Mac: `studio-sign-in.ts` and `studio-update.ts`.
 * The app reads its actions from a folder and answers there.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

export interface Node { id: string, visible: boolean, value?: unknown, label?: string }
interface AppWindow { name: string, route: string, errors: unknown[], nodes: Node[] }
interface Updater { currentVersion: string, state: string, version?: string, error?: string, reason?: string }
interface AppState { appearance: string, windows: AppWindow[], statusItems: Array<{ id: string, shown: boolean }>, updater: Updater }

/** One launch of the app. Its folder holds what was typed, so it is removed when the app closes. */
export class Studio {
  private readonly dir = mkdtempSync(join(tmpdir(), 'studio-driver-'))
  private readonly child: Bun.Subprocess
  private actions = 0
  /** The app started itself again, so the process started here is gone. */
  private restarted = false

  constructor(app: string, private readonly output: string, launch: string) {
    const log = Bun.file(join(output, `${launch}.log`))
    const binaries = join(resolve(app), 'Contents/MacOS')
    this.child = Bun.spawn([join(binaries, readdirSync(binaries)[0]!), '--test-dir', this.dir], { stdout: log, stderr: log })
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
      const found = check()
      if (found)
        return found
      if (this.child.exitCode !== null && !this.restarted)
        throw new Error(`Studio stopped with ${this.child.exitCode} while waiting for ${what}`)
    }
    const open = this.window()
    const shown = open?.nodes.filter(n => n.visible && !n.id.startsWith('craft-')).map(n => n.id)
    throw new Error(`No ${what} after ${seconds} seconds. Screen ${open?.route}: ${shown?.join(', ')}. Errors: ${JSON.stringify(open?.errors ?? [])}. Updater: ${JSON.stringify(this.state()?.updater)}`)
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

  /** Presses a button by what it says, where the screen gives it no id of its own. */
  async pressLabel(label: string, window = 'main'): Promise<void> {
    const button = await this.until(`${label} button`, () => this.window(window)?.nodes.find(n => n.label === label && n.visible))
    await this.act({ action: 'press', window, target: button.id })
  }

  async signIn(email: string, password: string): Promise<void> {
    await this.type('signin-email', email)
    await this.type('signin-password', password)
    await this.press('signin-submit')
    await this.see('overview-title')
    await this.until('account in the title', () => this.node('studio-account')?.value === email)
  }

  /** Runs `restart`, which makes the app quit and open again, and goes on with the new one: it reads the same folder. */
  async throughRestart(restart: () => Promise<void>): Promise<void> {
    this.restarted = true
    await restart()
    const stopped = await Promise.race([this.child.exited, Bun.sleep(30_000)])
    if (stopped === undefined)
      throw new Error('Studio did not quit within 30 seconds to start again')
    rmSync(join(this.dir, 'state.json'), { force: true })
    await this.until('Studio opened again', () => this.state(), 60)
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
      copyFileSync(String(path), join(this.output, `${name}-${value}.png`))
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
      if (this.restarted)
        await Bun.sleep(2000)
    }
    finally {
      this.close()
    }
  }

  close(): void {
    if (this.child.exitCode === null)
      this.child.kill('SIGKILL')
    // Only the copy started with this folder.
    if (this.restarted)
      Bun.spawnSync(['pkill', '-KILL', '-f', '--', `--test-dir ${this.dir}`])
    rmSync(this.dir, { recursive: true, force: true })
  }
}

/** Runs `steps` in a fresh launch; when one fails, last pictures say where it was. */
export async function launch(app: string, output: string, name: string, steps: (studio: Studio) => Promise<void>): Promise<void> {
  const studio = new Studio(app, output, name)
  try {
    await steps(studio)
    await studio.quit()
    process.stdout.write(`${name}: passed\n`)
  }
  catch (error) {
    // The whole screen first: a question from macOS is in no picture the app takes of itself.
    Bun.spawnSync(['screencapture', '-x', join(output, `failed-${name}-screen.png`)])
    await studio.picture(`failed-${name}`).catch(() => undefined)
    throw error
  }
  finally {
    studio.close()
  }
}
