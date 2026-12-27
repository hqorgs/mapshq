/**
 * Official lists that give house numbers but are no address register: the
 * build joins them to streets it knows, beside the businesses of Overture
 * (app/Data/BusinessHouses.ts).
 */

import { buildConfig } from './BuildProgress'
import { FOOD_REGISTER_SOURCE, FOOD_REGISTER_URL, prepareFoodRegister } from './FoodRegister'
import { MEXICAN_BUSINESSES_SOURCE, MEXICAN_BUSINESSES_URL, prepareMexicanBusinesses } from './MexicanBusinesses'

export interface HouseRegisterSource {
  /** Its `DataSource` slug. */
  slug: string
  url: string
  /** The name of its directory under the source cache. */
  name: string
  /** The snapshot to build from, `YYYY-MM-DD`. */
  version: () => string
  /** Writes `line`, `reading`, `number`, `street`, `lat`, `lon` as Parquet, once, and returns its path. */
  prepare: (options: { version: string, dir: string }) => Promise<string>
}

export const HOUSE_REGISTERS: Readonly<Record<string, HouseRegisterSource>> = {
  GB: { slug: FOOD_REGISTER_SOURCE, url: FOOD_REGISTER_URL, name: 'food-register', version: () => buildConfig().foodRegisterVersion, prepare: prepareFoodRegister },
  MX: { slug: MEXICAN_BUSINESSES_SOURCE, url: MEXICAN_BUSINESSES_URL, name: 'denue', version: () => buildConfig().denueVersion, prepare: prepareMexicanBusinesses },
}
