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
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { generateXcodeProject, resolveXcodegen } from '@stacksjs/actions/build/ios-toolchain'
import type { SimulatorStep } from 'craft-native/ios'
import { initSimulatorDriver, serializeSimulatorSteps } from 'craft-native/ios'
import { localBase, startLocalServer } from './local-server'

const APP = 'org.mapshq.companion'
const [device, outputArg] = process.argv.slice(2)
const base = localBase()
if (!device || !outputArg)
  throw new Error('Usage: bun scripts/companion-sign-in.ts <simulator udid> <output directory>')
const output = resolve(outputArg)

async function run(args: string[], options: { cwd?: string, quiet?: boolean } = {}): Promise<string> {
  const child = Bun.spawn(args, { cwd: options.cwd, stdout: 'pipe', stderr: 'inherit' })
  const text = await new Response(child.stdout).text()
  if (!options.quiet)
    process.stdout.write(text)
  const code = await child.exited
  if (code !== 0)
    throw new Error(`${args.slice(0, 3).join(' ')} exited with ${code}`)
  return text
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

const xcodegen = await resolveXcodegen(process.cwd())
const server = await startLocalServer(base, output)
try {
  const { email, password } = await server.createAccount()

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
  server.stop()
  await run(['xcrun', 'simctl', 'ui', device, 'appearance', 'light'], { quiet: true }).catch(() => undefined)
}
