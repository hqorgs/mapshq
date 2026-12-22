import { clearApiKeyCache, createApiKey } from '@stacksjs/auth'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status } from '@stacksjs/stx/native/testing'
import { actingAs, http } from '@stacksjs/testing'
import { join } from 'node:path'
import { currentTermsVersion, recordTermsAcceptance } from '../../app/Legal/terms'
import Project from '../../app/Models/Project'
import { freshBillingState } from './billing'

const { default: User } = await import('@stacksjs/defaults/app/Models/User.ts' as string) as { default: any }
const { default: Team } = await import('@stacksjs/defaults/app/Models/Team.ts' as string) as { default: any }
const { default: TeamMember } = await import('@stacksjs/defaults/app/Models/TeamMember.ts' as string) as { default: any }

const ROOT = join(import.meta.dir, '..', '..')

export interface StudioTeam {
  user: { id: number }
  teamId: number
  project: { id: number, uuid: string }
  key: { id: number, uuid: string }
}

/** A signed-in owner with a project and one key, on a fresh database. */
export async function studioTeam(name: string, scopes: string[] = ['geocode']): Promise<StudioTeam> {
  await freshBillingState(name)
  clearApiKeyCache()
  const user = await User.create({ name: 'Studio', email: `studio@${name}.test`, password: 'correct horse battery staple' })
  const team = await Team.create({ name: 'Studio Co' })
  await TeamMember.create({ team_id: team.id, user_id: user.id, role: 'owner', status: 'active' })
  await recordTermsAcceptance(team.id, currentTermsVersion())
  const project = await Project.create({ team_id: team.id, name: 'Storefront', slug: 'storefront' })
  const { key } = await createApiKey({ owner: { type: 'Project', id: Number(project.id) }, name: 'web', kind: 'secret', scopes })
  return { user, teamId: Number(team.id), project: { id: Number(project.id), uuid: String(project.uuid) }, key: { id: Number(key.id), uuid: String(key.uuid) } }
}

export async function compileStudio(...screens: string[]): Promise<{ code: string, errors: unknown[] }> {
  const bundle = await compileNativeBundle({
    screens: Object.fromEntries(screens.map(s => [s, join(ROOT, `resources/native/${s}.stx`)])),
    initialScreen: screens[0]!,
  })
  return { code: bundle.code, errors: bundle.diagnostics.filter((d: { level?: string }) => d.level === 'error') }
}

/**
 * A Studio screen whose requests the app's own routes answer, as `user`: what
 * a screen sends and reads is checked against the server, never a copy of it.
 * Like a real host it has Craft's `crypto` and no global one.
 */
export function mountStudio(code: string, screen: string, user: { id: number }, options: Record<string, any> = {}) {
  const clipboard: string[] = []
  const storage: Record<string, unknown> = options.storage ?? {}
  const keychain: Record<string, string> = options.signedOut ? {} : { 'mapshq.session': JSON.stringify({ token: 'studio-session', email: 'studio@mapshq.test' }) }
  const view = mountNativeScreen(code, screen, {
    platform: 'macos',
    appURL: 'https://mapshq.org',
    apiBase: 'https://mapshq.org',
    secureStorage: keychain,
    storage,
    params: options.params,
    globals: { crypto: undefined },
    craft: { crypto: { randomUUID: async () => crypto.randomUUID() }, ...options.craft },
    native: (module, method, args) => {
      if (module === 'SecureStorage' && method === 'get')
        return keychain[String(args[0])] ?? null
      if (module === 'Storage' && method === 'get')
        return storage[String(args[0])] ?? null
      if (module === 'Clipboard' && method === 'write') {
        clipboard.push(String(args[0]))
        return true
      }
      return undefined
    },
    api: async (path, init) => {
      // Signed out, the server sees exactly the headers the app sent: no session, and no cookie it did not name.
      const post = init.method && init.method !== 'GET'
      const headers = (init.headers ?? {}) as Record<string, string>
      const as = actingAs(user)
      const res = options.signedOut
        ? await (post ? http.post(path, { body: String(init.body ?? '{}'), headers }) : http.get(path, { headers }))
        : await (post ? as.post(path, JSON.parse(String(init.body ?? '{}'))) : as.get(path))
      return status(res.status, await res.json())
    },
  })
  return { view, clipboard, storage }
}
