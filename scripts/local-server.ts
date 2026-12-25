/**
 * This checkout's own server and a development account, for the scripts that
 * sign in to a real build of a native app (#227): `companion-sign-in.ts` on an
 * iOS Simulator and `studio-sign-in.ts` on a Mac.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { makeSampleRelease } from '../tests/fixtures/release'

export interface LocalServer {
  createAccount: () => Promise<{ email: string, password: string }>
  stop: () => void
}

/** The address the app was built for. Only this machine: the scripts create an account and type its password. */
export function localBase(): URL {
  const base = new URL(process.env.APP_URL || 'http://localhost:3977')
  if (base.hostname !== 'localhost')
    throw new Error(`APP_URL must be a localhost address, not ${base.origin}`)
  return base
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

/** The search index the server answers from: two German streets, made for this run. A developer's own release stays as it is. */
async function sampleSearch(output: string, env: Record<string, string | undefined>): Promise<Record<string, string>> {
  const release = 'app-check'
  const dir = join(output, 'search', release)
  const pointer = { MAPS_RELEASE_POINTER: join(output, 'search', 'current.json') }
  await makeSampleRelease(dir, release)
  const child = Bun.spawn(['./buddy', 'maps:load', '--release', release, '--dir', dir], { env: { ...env, ...pointer }, stdout: 'pipe', stderr: 'pipe' })
  const said = (await Promise.all([child.stdout, child.stderr].map(stream => new Response(stream).text()))).join('')
  if (await child.exited !== 0)
    throw new Error(`buddy maps:load could not load the sample release: ${said}`)
  return pointer
}

/** Starts the API and the site, logging to `output`, and waits until they answer. */
export async function startLocalServer(base: URL, output: string): Promise<LocalServer> {
  mkdirSync(output, { recursive: true })
  const apiPort = String(Number(base.port) + 1)
  const own = { ...process.env, APP_ENV: 'development', PORT: base.port, PORT_API: apiPort }
  const env = { ...own, ...await sampleSearch(output, own) }

  // Each server has its own process group, so stopping it stops what it started.
  const children = [
    { args: ['./buddy', 'dev', '--api', '--port', apiPort], log: 'api.log' },
    { args: ['./buddy', 'serve', '--port', base.port], log: 'web.log' },
  ].map(({ args, log }) => {
    const file = Bun.file(join(output, log))
    return Bun.spawn(args, { env, stdout: file, stderr: file, detached: true })
  })
  const stop = (): void => {
    for (const child of children) {
      try {
        process.kill(-child.pid, 'SIGTERM')
      }
      catch {
        // It has already stopped.
      }
    }
  }

  try {
    await ready(new URL('/api/csrf-token', base).href)
  }
  catch (error) {
    stop()
    throw error
  }

  return {
    stop,
    // The command logs the password to stderr, so neither stream is shown.
    async createAccount() {
      const child = Bun.spawn(['./buddy', 'maps:dev-account'], { env, stdout: 'ignore', stderr: 'pipe' })
      const text = await new Response(child.stderr).text()
      const [, email, password] = /Created (\S+)\. Its password[^\n]*\n\s*(\S+)/.exec(text) ?? []
      if (await child.exited !== 0 || !email || !password)
        throw new Error('buddy maps:dev-account did not create a new account; start from an empty database')
      if (process.env.GITHUB_ACTIONS)
        process.stdout.write(`::add-mask::${password}\n`)
      return { email, password }
    },
  }
}
