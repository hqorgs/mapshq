/**
 * Signs in to the companion app on an iOS Simulator, against this checkout's
 * own server (#227): a wrong password, the right one, then a relaunch that must
 * still be signed in. It ends with a screenshot of each tab in light and dark
 * (#225). `.github/workflows/mobile.yml` runs it after building the app with
 * `APP_URL` set to the same address.
 *
 *   APP_URL=http://localhost:3977 bun scripts/companion-sign-in.ts <simulator udid> <output directory>
 *
 * The database must be migrated and empty: the development account's password
 * is only known to the run that creates it.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { generateXcodeProject, resolveXcodegen } from '@stacksjs/actions/build/ios-toolchain'
import type { SimulatorStep } from 'craft-native/ios'
import { initSimulatorDriver, serializeSimulatorSteps } from 'craft-native/ios'

const APP = 'org.mapshq.companion'
const [device, outputArg] = process.argv.slice(2)
const base = new URL(process.env.APP_URL || 'http://localhost:3977')
if (!device || !outputArg)
  throw new Error('Usage: bun scripts/companion-sign-in.ts <simulator udid> <output directory>')
if (base.hostname !== 'localhost')
  throw new Error(`APP_URL must be a localhost address, not ${base.origin}`)
const output = resolve(outputArg)
const apiPort = String(Number(base.port) + 1)
const env = { ...process.env, APP_ENV: 'development', PORT: base.port, PORT_API: apiPort }

async function run(args: string[], options: { cwd?: string, quiet?: boolean } = {}): Promise<string> {
  const child = Bun.spawn(args, { cwd: options.cwd, env, stdout: 'pipe', stderr: 'inherit' })
  const text = await new Response(child.stdout).text()
  if (!options.quiet)
    process.stdout.write(text)
  const code = await child.exited
  if (code !== 0)
    throw new Error(`${args.slice(0, 3).join(' ')} exited with ${code}`)
  return text
}

/** A server in its own process group, so stopping it stops what it started. */
function serve(args: string[], log: string): () => void {
  const file = Bun.file(join(output, log))
  const child = Bun.spawn(args, { env, stdout: file, stderr: file, detached: true })
  return () => {
    try {
      process.kill(-child.pid, 'SIGTERM')
    }
    catch {
      // It has already stopped.
    }
  }
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 90; attempt++) {
    const answer = await fetch(url).catch(() => undefined)
    if (answer?.ok)
      return
    await Bun.sleep(1000)
  }
  throw new Error(`${url} did not answer within 90 seconds`)
}

/** The development account. The command logs its password to stderr, so neither stream is shown. */
async function createAccount(): Promise<{ email: string, password: string }> {
  const child = Bun.spawn(['./buddy', 'maps:dev-account'], { env, stdout: 'ignore', stderr: 'pipe' })
  const text = await new Response(child.stderr).text()
  const [, email, password] = /Created (\S+)\. Its password[^\n]*\n\s*(\S+)/.exec(text) ?? []
  if (await child.exited !== 0 || !email || !password)
    throw new Error('buddy maps:dev-account did not create a new account; start from an empty database')
  // The typed steps can appear in Xcode's own output.
  if (process.env.GITHUB_ACTIONS)
    process.stdout.write(`::add-mask::${password}\n`)
  return { email, password }
}

/** Drive one journey through the installed app and keep its screenshots. */
async function journey(name: string, steps: SimulatorStep[]): Promise<void> {
  const driver = join(output, 'driver')
  const result = join(output, `${name}.xcresult`)
  rmSync(result, { recursive: true, force: true })
  initSimulatorDriver({
    output: driver,
    projectName: 'CompanionDriver',
    bundleId: APP,
    tabs: ['Overview', 'Alerts'],
    script: serializeSimulatorSteps(steps),
  })
  generateXcodeProject(xcodegen, driver)
  try {
    await run([
      'xcodebuild', '-project', 'CompanionDriver.xcodeproj', '-scheme', 'CompanionDriver', '-quiet',
      '-destination', `id=${device}`, '-derivedDataPath', join(driver, 'build'), '-resultBundlePath', result,
      '-parallel-testing-enabled', 'NO', '-collect-test-diagnostics', 'never', 'CODE_SIGNING_ALLOWED=NO', 'test',
    ], { cwd: driver })
  }
  finally {
    // No result means Xcode stopped before the test ran, and its own error says why.
    if (existsSync(result))
      await run(['xcrun', 'xcresulttool', 'export', 'attachments', '--path', result, '--output-path', join(output, name)], { quiet: true })
  }
  // The bundle holds the typed steps, the password among them.
  rmSync(result, { recursive: true, force: true })
}

mkdirSync(output, { recursive: true })
const xcodegen = await resolveXcodegen(process.cwd())
const stops = [
  serve(['./buddy', 'dev', '--api', '--port', apiPort], 'api.log'),
  serve(['./buddy', 'serve', '--port', base.port], 'web.log'),
]
try {
  await ready(new URL('/api/csrf-token', base).href)

  const { email, password } = await createAccount()

  await journey('sign-in', [
    { command: 'launch' },
    { command: 'expectid', text: 'signin-title', seconds: 30 },
    { command: 'shot', name: 'sign-in-light' },
    { command: 'typeid', id: 'signin-email', text: email },
    { command: 'typeid', id: 'signin-password', text: 'not-the-password' },
    { command: 'tapid', text: 'signin-submit' },
    { command: 'expectid', text: 'signin-error', seconds: 20 },
    { command: 'labelid', id: 'signin-error', text: 'Invalid email or password.' },
    { command: 'shot', name: 'wrong-password' },
    // A fresh form, so nothing of the wrong password is left in the field.
    { command: 'terminate' },
    { command: 'launch' },
    { command: 'expectid', text: 'signin-email', seconds: 30 },
    { command: 'typeid', id: 'signin-email', text: email },
    { command: 'typeid', id: 'signin-password', text: password },
    { command: 'tapid', text: 'signin-submit' },
    { command: 'dismiss', text: 'Not Now' },
    { command: 'expectid', text: 'overview-title', seconds: 30 },
    { command: 'absentid', text: 'overview-error' },
    { command: 'terminate' },
    { command: 'launch' },
    { command: 'expectid', text: 'overview-title', seconds: 30 },
    { command: 'absentid', text: 'signin-title' },
  ])

  for (const appearance of ['light', 'dark']) {
    await run(['xcrun', 'simctl', 'ui', device, 'appearance', appearance])
    await journey(`screens-${appearance}`, [
      { command: 'launch' },
      { command: 'expectid', text: 'overview-title', seconds: 30 },
      { command: 'wait', seconds: 2 },
      { command: 'shot', name: `overview-${appearance}` },
      { command: 'tab', text: 'Alerts' },
      { command: 'expectid', text: 'alerts-title', seconds: 15 },
      { command: 'shot', name: `alerts-${appearance}` },
      { command: 'tab', text: 'Overview' },
      { command: 'expectid', text: 'overview-title', seconds: 15 },
    ])
  }
}
finally {
  for (const stop of stops)
    stop()
  await run(['xcrun', 'simctl', 'ui', device, 'appearance', 'light'], { quiet: true }).catch(() => undefined)
}
