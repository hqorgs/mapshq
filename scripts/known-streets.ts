/**
 * Makes `database/data/known-streets.json` (#328): the streets and squares of
 * the launch countries that Wikipedia has articles about, from Wikidata (CC0).
 *
 *   bun scripts/known-streets.ts
 *
 * The query service lists them, and Wikidata's API describes them: its query
 * service runs into its time limit when it is asked for the names as well.
 * Run it once or twice a year; a build reads the file and never Wikidata.
 */
import type { KnownStreet, KnownStreetsFile } from '../app/Data/KnownStreets'
import { knownStreetsFile, MIN_ARTICLES } from '../app/Data/KnownStreets'
import { COUNTRY_BOUNDS } from '../app/Data/CountryBounds'
import { PROFILES } from '../app/Search/profiles'

/** Streets and squares with every kind below them, and what is just called a road or a thoroughfare: Piccadilly is, but so are kinds below it that no house stands on. */
const KINDS = ['wdt:P31/wdt:P279* wd:Q79007', 'wdt:P31/wdt:P279* wd:Q174782', 'wdt:P31 wd:Q34442', 'wdt:P31 wd:Q83620']
/** Sites that end in `wiki` and hold no articles about a street. */
const NO_ARTICLES = new Set(['commonswiki', 'wikidatawiki', 'specieswiki', 'metawiki', 'sourceswiki', 'mediawikiwiki'])
const HEADERS = { 'User-Agent': 'known-streets/1.0 (yearly refresh of a data file)' }

interface Entity {
  labels?: Record<string, { value: string }>
  aliases?: Record<string, Array<{ value: string }>>
  sitelinks?: Record<string, unknown>
  claims?: Record<string, Array<{ rank: string, mainsnak: { datavalue?: { value: any } } }>>
}

/** Between two requests: Wikidata refuses a client that asks faster. */
const PAUSE_MS = 2_000
/** Before asking a busy API again, and how long to go on: it can lag behind its edits for an hour. */
const BUSY_MS = 20_000
const MAX_BUSY_MS = 3 * 3_600_000

/** An answer as JSON, asked ten times at most; a refusal says how long to wait. */
async function ask<T>(url: string, init: RequestInit = {}): Promise<T> {
  let busy = 0
  for (let tries = 1; ; tries++) {
    let wait = tries * 15_000
    try {
      const response = await fetch(url, { ...init, headers: { ...HEADERS, Accept: 'application/json' }, signal: AbortSignal.timeout(90_000) })
      if (response.ok) {
        // The API says that it is too busy (`maxlag`) with a 200 and an `error`.
        const answer = await response.json() as T & { error?: { code: string } }
        if (!answer.error)
          return answer
        if (answer.error.code !== 'maxlag' || (busy += BUSY_MS) > MAX_BUSY_MS)
          throw new Error(`${new URL(url).host} answered ${answer.error.code}`)
        await Bun.sleep(BUSY_MS)
        tries--
        continue
      }
      wait = Math.max(wait, Number(response.headers.get('Retry-After') ?? 0) * 1000)
      throw new Error(`${new URL(url).host} answered ${response.status}`)
    }
    catch (error) {
      if (tries === 10 || wait > 300_000)
        throw error
      await Bun.sleep(wait)
    }
  }
}

/** The rows of a Wikidata query, each variable as text. */
async function query(sparql: string): Promise<Array<Record<string, string>>> {
  const answer = await ask<{ results: { bindings: Array<Record<string, { value: string }>> } }>('https://query.wikidata.org/sparql?format=json', { method: 'POST', body: new URLSearchParams({ query: sparql }) })
  return answer.results.bindings.map(row => Object.fromEntries(Object.entries(row).map(([key, { value }]) => [key, value.replace('http://www.wikidata.org/entity/', '')])))
}

/** The values of a property, the preferred ones only when some are. */
function values(entity: Entity, property: string): any[] {
  const claims = (entity.claims?.[property] ?? []).filter(claim => claim.rank !== 'deprecated' && claim.mainsnak.datavalue)
  const preferred = claims.filter(claim => claim.rank === 'preferred')
  return (preferred.length ? preferred : claims).map(claim => claim.mainsnak.datavalue!.value)
}

const languages = new Map(PROFILES.map(profile => [profile.code as string, [...new Set([...profile.languages, 'en', 'mul'])]]))
const countryOf = new Map((await query(`SELECT ?country ?code WHERE { VALUES ?code { ${[...languages.keys()].map(code => `"${code}"`).join(' ')} } ?country wdt:P297 ?code }`)).map(row => [row.country!, row.code!]))

const boxes = [...languages.keys()].flatMap(code => COUNTRY_BOUNDS[code] ?? [])
const ids = new Set<string>()
for (const kind of KINDS) {
  for (const row of await query(`SELECT ?item ?point WHERE { ?item ${kind} ; wdt:P625 ?point ; wikibase:sitelinks ?links . FILTER(?links >= ${MIN_ARTICLES}) }`)) {
    const [lng, lat] = row.point!.match(/-?[\d.]+/g)!.map(Number) as [number, number]
    if (boxes.some(([west, south, east, north]) => lng >= west && lng <= east && lat >= south && lat <= north))
      ids.add(row.item!)
  }
}
console.log(`${ids.size} streets and squares with ${MIN_ARTICLES} pages or more, in or near the launch countries`)

const streets: KnownStreet[] = []
const wanted = [...new Set([...languages.values()].flat())].join('|')
const all = [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
for (let i = 0; i < all.length; i += 50) {
  const { entities } = await ask<{ entities: Record<string, Entity> }>(`https://www.wikidata.org/w/api.php?${new URLSearchParams({ action: 'wbgetentities', format: 'json', maxlag: '5', props: 'labels|aliases|claims|sitelinks', languages: wanted, ids: all.slice(i, i + 50).join('|') })}`)
  for (const [id, entity] of Object.entries(entities)) {
    const country = values(entity, 'P17').map(value => countryOf.get(value.id)).find(Boolean)
    const point = values(entity, 'P625')[0] as { latitude: number, longitude: number } | undefined
    const articles = Object.keys(entity.sitelinks ?? {}).filter(site => site.endsWith('wiki') && !NO_ARTICLES.has(site)).length
    if (!country || !point || articles < MIN_ARTICLES)
      continue
    const spoken = languages.get(country)!
    const names = new Set([
      ...values(entity, 'P1705').map(value => value.text as string),
      ...spoken.flatMap(language => entity.labels?.[language]?.value ?? []),
      ...spoken.flatMap(language => entity.aliases?.[language] ?? []).map(alias => alias.value),
    ])
    if (names.size)
      streets.push([id, country, Number(point.latitude.toFixed(5)), Number(point.longitude.toFixed(5)), articles, ...names])
  }
  if (i % 1000 === 0)
    console.log(`${i} of ${all.length} read`)
  await Bun.sleep(PAUSE_MS)
}

const head: Omit<KnownStreetsFile, 'streets'> = { source: 'https://www.wikidata.org', licence: 'CC0-1.0', fetched: new Date().toISOString().slice(0, 10) }
// One street a line, so a refresh shows what changed.
await Bun.write(knownStreetsFile(), `${JSON.stringify(head).slice(0, -1)},"streets":[\n${streets.map(street => JSON.stringify(street)).join(',\n')}\n]}\n`)
console.log(`${streets.length} of them in the launch countries, written to ${knownStreetsFile()}`)
