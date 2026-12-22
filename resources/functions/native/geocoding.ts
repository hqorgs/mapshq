/**
 * Geocoding from a native Studio screen (#135, #136).
 *
 * A signed-in person's session is not an API key, and `/v1` reads a bearer
 * that is not a key as no key at all. So Studio calls what the web playground
 * calls: `/api/playground/*`, run for one of the team's keys named by id. The
 * request is metered to that key's team, and the app never holds a key.
 */

import type { NativeApi } from '@stacksjs/stx/native/session'
import type { PlaygroundRequest } from '../../components/PlaygroundState'
import type { GeocodeAnswer } from '../playground/request'
import { playgroundPath } from '../../components/PlaygroundState'
import { getStudioCraft, NativeApiError } from './session'

/** A key of the team that may geocode, by its id and its project's. */
export interface StudioKey {
  project: string
  key: string
  label: string
}

const KEY_STORAGE = 'mapshq.studio.playground_key'

export const NO_KEY_MESSAGE = 'Your team has no active key with the geocode scope. Create one under Keys.'

interface KeyRow {
  id: string
  name?: string
  scopes?: string[]
  revokedAt?: string | null
  expiresAt?: string | null
}

/** Every active key of the team's projects that holds the `geocode` scope. */
export async function listStudioKeys(api: NativeApi, now = Date.now()): Promise<StudioKey[]> {
  const projects = (await api.get<{ data?: Array<{ uuid: string, name: string }> }>('/api/projects')).data ?? []
  const perProject = await Promise.all(projects.map(async (project) => {
    const rows = (await api.get<{ data?: KeyRow[] }>(`/api/projects/${encodeURIComponent(project.uuid)}/keys`)).data ?? []
    return rows
      .filter(row => !row.revokedAt && (!row.expiresAt || Date.parse(row.expiresAt) > now) && row.scopes?.includes('geocode'))
      .map(row => ({ project: project.uuid, key: row.id, label: `${project.name} · ${row.name || 'Unnamed key'}` }))
  }))
  return perProject.flat()
}

/** The key picked last time while it is still usable, else the first one. */
export async function preferredStudioKey(keys: readonly StudioKey[]): Promise<StudioKey | null> {
  const saved = await getStudioCraft()?.storage?.get<string>(KEY_STORAGE)
  return keys.find(k => k.key === saved) ?? keys[0] ?? null
}

export async function rememberStudioKey(key: StudioKey): Promise<void> {
  await getStudioCraft()?.storage?.set(KEY_STORAGE, key.key)
}

/** Run a playground request as `key`. */
export async function sendAs(api: NativeApi, key: StudioKey, request: PlaygroundRequest, signal?: AbortSignal): Promise<GeocodeAnswer> {
  return await api.get<GeocodeAnswer>(playgroundPath(request, key), { signal }) ?? {}
}

/** One typeahead billing session (#54): every suggest and the retrieve that ends it share a token. */
export interface BillingSession {
  token: () => Promise<string>
  /** The session was retrieved, so the next search starts another. */
  end: () => void
}

/**
 * The API accepts only a UUID v4. A native screen has no global `crypto`;
 * Craft offers its own, which answers later, so the pending token is kept and
 * two quick keystrokes cannot start two sessions.
 */
export function billingSession(): BillingSession {
  let current: Promise<string> | undefined
  const create = async (): Promise<string> => {
    const craft = getStudioCraft() as { crypto?: { randomUUID: () => Promise<string> } } | null
    return craft?.crypto ? await craft.crypto.randomUUID() : crypto.randomUUID()
  }
  return {
    token: () => current ??= create().catch((error) => {
      current = undefined
      throw error
    }),
    end: () => { current = undefined },
  }
}

/** What went wrong, in the server's words when it gave any (`detail` in a problem body). */
export function apiErrorText(error: unknown, fallback: string): string {
  if (error instanceof NativeApiError) {
    const body = error.body as { detail?: unknown, message?: unknown, error?: unknown } | undefined
    const said = body && typeof body === 'object' ? body.detail ?? body.message ?? body.error : undefined
    return typeof said === 'string' && said ? said : error.kind === 'network' ? 'MapsHQ could not be reached. Check your connection and try again.' : fallback
  }
  return error instanceof Error && error.message ? error.message : fallback
}

/** The id a suggestions popover reports as selected. */
export function selectedId(event: unknown): string {
  const e = event as { id?: unknown, nativeEvent?: { id?: unknown } } | string | null
  return typeof e === 'string' ? e : String(e?.id ?? e?.nativeEvent?.id ?? '')
}

export interface Typeahead {
  /** The field changed: ask once typing pauses. */
  type: (text: string) => void
  /** Ask now. */
  run: (text: string) => Promise<void>
  /** Drop the pending request and any answer still on its way. */
  cancel: () => void
}

/**
 * Debounced search where only the newest text may answer. Typing again aborts
 * the request in flight, and an answer that arrives anyway is ignored, so a
 * slow response never replaces a newer one.
 */
export function typeahead<T>(options: {
  delay: number
  ask: (text: string, signal: AbortSignal) => Promise<T>
  busy: (busy: boolean) => void
  answer: (answer: T | null) => void
  fail: (error: unknown) => void
}): Typeahead {
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: AbortController | undefined
  let turn = 0

  function cancel(): void {
    turn++
    clearTimeout(timer)
    active?.abort()
    active = undefined
    options.busy(false)
  }

  async function run(text: string): Promise<void> {
    cancel()
    const q = text.trim()
    if (!q) {
      options.answer(null)
      return
    }
    const mine = turn
    const controller = new AbortController()
    active = controller
    options.busy(true)
    try {
      const answer = await options.ask(q, controller.signal)
      if (mine === turn)
        options.answer(answer)
    }
    catch (error) {
      if (mine === turn)
        options.fail(error)
    }
    finally {
      if (mine === turn)
        options.busy(false)
    }
  }

  return {
    cancel,
    run,
    type(text) {
      cancel()
      timer = setTimeout(() => void run(text), options.delay)
    },
  }
}
