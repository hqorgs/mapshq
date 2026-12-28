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
import { chosenTownNames, foreignNames, leastPeople, townNameLanguages, townOfStreet, WORD_IN_STREETS } from '../app/Data/OtherTownNames'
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
  // Not the parts of a town (`PPLX`): Moabit's streets are in Berlin.
  const places = parseGeoNamesCities((await geonamesTables(dir)).cities)
    .map(place => ({ ...place, home: homeCountry(place.country) }))
    .filter(place => /^PPL(?!X)/.test(place.feature) && profileFor(place.home) && !LISTED_ELSEWHERE.has(place.home) && place.population >= leastPeople(place.home))
  const names = await readPlaceNames(await downloadAlternateNames(dir), new Map(places.map(place => [place.id, townNameLanguages(place.home)])))

  interface Town extends NamedTown { lat: number, lng: number, asked: string[], streets: number, shown: Map<string, number>, found: Map<string, number> }
  const near = new Map<string, Town[]>()
  const towns: Town[] = []
  for (const place of places) {
    const known = names.get(place.id)
    const others = foreignNames(place.home, place.name, known)
    if (!known || !others.length)
      continue
    const town: Town = { country: place.home, name: place.name, names: known, lat: place.lat, lng: place.lng, asked: [...nameForms(place.name, profileFor(place.home)), ...others], streets: 0, shown: new Map(), found: new Map() }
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
  const inStreets = new Map<string, number>()
  const wanted = new Set(towns.flatMap(town => foreignNames(town.country, town.name, town.names).map(name => `${town.country}|${name}`)))
  for await (const { country, name: street, locality, location: { lat, lng } } of streamStreetDocuments(resolve(streets))) {
    // Names of up to three words, as a street's own name holds them.
    const words = street.split(' ')
    for (let from = 0; from < words.length; from++) {
      for (let to = from + 1; to <= Math.min(words.length, from + 3); to++) {
        const key = `${country}|${words.slice(from, to).join(' ')}`
        if (wanted.has(key))
          add(inStreets, key)
      }
    }
    for (const name of locality) add(everywhere, `${country}|${name}`)
    for (const town of near.get(`${country}|${Math.floor(lat / CELL_DEG)}|${Math.floor(lng / CELL_DEG)}`) ?? []) {
      const shown = townOfStreet(locality, town.asked)
      if (!shown || 111 * Math.hypot(lat - town.lat, (lng - town.lng) * Math.cos(lat * Math.PI / 180)) > NEAR_KM)
        continue
      town.streets++
      add(town.shown, shown)
      for (const name of locality) add(town.found, name)
    }
  }

  const countries = chosenTownNames(towns.filter(town => town.streets), (country, name) => everywhere.get(`${country}|${name}`) ?? 0, (country, name) => inStreets.get(`${country}|${name}`) ?? 0)
  const words = [...inStreets].filter(([, streets]) => streets > WORD_IN_STREETS).sort((a, b) => b[1] - a[1])
  console.log(`in street names, left out where the town is small: ${words.map(([name, streets]) => `${name} (${streets})`).join(', ')}`)
  const about: Omit<TownNamesFile, 'countries'> = { source: 'https://www.geonames.org cities500 and alternateNamesV2, names with a language', licence: 'CC-BY-4.0', release }
  const lines = Object.entries(countries).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([country, list]) => `${JSON.stringify(country)}:{\n${Object.entries(list).map(([town, others]) => `${JSON.stringify(town)}:${JSON.stringify(others)}`).join(',\n')}\n}`)
  await Bun.write('resources/data/town-names.json', `${JSON.stringify(about).slice(0, -1)},"countries":{\n${lines.join(',\n')}\n}}\n`)
  for (const [country, list] of Object.entries(countries))
    console.log(`${country}: ${Object.values(list).flat().length} names of ${Object.keys(list).length} towns`)
}
finally {
  rmSync(dir, { recursive: true, force: true })
}
