/**
 * Makes `resources/data/town-names.json` (#424): the names of towns in other
 * languages, by the name the country's register has.
 *
 *   bun scripts/town-names.ts <folder with a release's street files> <release>
 *
 * Read are GeoNames' towns and their names per language, and the towns of the
 * release's streets. Run it with a new release; the list is code, and needs no
 * new build.
 */
import type { NamedTown } from '../app/Data/OtherTownNames'
import type { TownNamesFile } from '../app/Search/otherTownNames'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseGeoNamesCities } from 'ts-maps/gazetteer'
import { geonamesTables } from '../app/Data/GeoNames'
import { chosenTownNames, foreignNames, leastPeople, townNameLanguages } from '../app/Data/OtherTownNames'
import { downloadAlternateNames, readPlaceNames } from '../app/Data/PlaceNames'
import { homeCountry } from '../app/Data/Territories'
import { nameForms } from '../app/Search/CountryProfile'
import { profileFor } from '../app/Search/profiles'
import { streamStreetDocuments } from '../app/Search/release'

/** A street this near a town with its name is the town's. */
const NEAR_KM = 25
const CELL_DEG = 0.25
/** The Philippines' towns are listed with their own source (`app/Data/sources/ph-psgc.ts`). */
const LISTED_ELSEWHERE = new Set(['PH'])

const [streets, release] = process.argv.slice(2)
if (!streets || !release)
  throw new Error('Give the folder with the street files, and the release\'s name')

const dir = mkdtempSync(join(tmpdir(), 'town-names-'))
try {
  const places = parseGeoNamesCities((await geonamesTables(dir)).cities)
    .map(place => ({ ...place, home: homeCountry(place.country) }))
    .filter(place => /^PPL/.test(place.feature) && profileFor(place.home) && !LISTED_ELSEWHERE.has(place.home) && place.population >= leastPeople(place.home))
  const names = await readPlaceNames(await downloadAlternateNames(dir), new Map(places.map(place => [place.id, townNameLanguages(place.home)])))

  interface Town extends NamedTown { lat: number, lng: number, asked: Set<string>, streets: number, shown: Map<string, number>, found: Map<string, number> }
  const near = new Map<string, Town[]>()
  const towns: Town[] = []
  for (const place of places) {
    const known = names.get(place.id)
    const others = foreignNames(place.home, place.name, known)
    if (!known || !others.length)
      continue
    const town: Town = { country: place.home, name: place.name, names: known, lat: place.lat, lng: place.lng, asked: new Set([...nameForms(place.name, profileFor(place.home)), ...others]), streets: 0, shown: new Map(), found: new Map() }
    towns.push(town)
    for (const y of [-1, 0, 1]) {
      for (const x of [-1, 0, 1]) {
        const cell = `${place.home}|${Math.floor(place.lat / CELL_DEG) + y}|${Math.floor(place.lng / CELL_DEG) + x}`
        const there = near.get(cell)
        if (there)
          there.push(town)
        else
          near.set(cell, [town])
      }
    }
  }

  const add = (counts: Map<string, number>, name: string): void => void counts.set(name, (counts.get(name) ?? 0) + 1)
  const everywhere = new Map<string, number>()
  for await (const { country, locality, location: { lat, lng } } of streamStreetDocuments(resolve(streets))) {
    for (const name of locality) add(everywhere, `${country}|${name}`)
    for (const town of near.get(`${country}|${Math.floor(lat / CELL_DEG)}|${Math.floor(lng / CELL_DEG)}`) ?? []) {
      if (!locality.some(name => town.asked.has(name)) || 111 * Math.hypot(lat - town.lat, (lng - town.lng) * Math.cos(lat * Math.PI / 180)) > NEAR_KM)
        continue
      town.streets++
      add(town.shown, locality[0]!)
      for (const name of locality) add(town.found, name)
    }
  }

  const countries = chosenTownNames(towns.filter(town => town.streets), (country, name) => everywhere.get(`${country}|${name}`) ?? 0)
  const about: Omit<TownNamesFile, 'countries'> = { source: 'https://www.geonames.org cities500 and alternateNamesV2, names with a language', licence: 'CC-BY-4.0', release }
  const lines = Object.entries(countries).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([country, list]) => `${JSON.stringify(country)}:{\n${Object.entries(list).map(([town, others]) => `${JSON.stringify(town)}:${JSON.stringify(others)}`).join(',\n')}\n}`)
  await Bun.write('resources/data/town-names.json', `${JSON.stringify(about).slice(0, -1)},"countries":{\n${lines.join(',\n')}\n}}\n`)
  for (const [country, list] of Object.entries(countries))
    console.log(`${country}: ${Object.values(list).flat().length} names of ${Object.keys(list).length} towns`)
}
finally {
  rmSync(dir, { recursive: true, force: true })
}
