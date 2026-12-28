/**
 * Parts of a country that GeoNames files under a code of their own, while
 * their addresses are their country's (#419): Saint-Denis lies in `RE`, and
 * its streets in France. Without this a town and its streets are in two
 * countries, and the towns are in none that is searched.
 */

import { foldText } from '../Search/normalize'

export interface Part {
  /** The country its addresses are filed under. */
  country: string
  /** What it is shown as. */
  name: string
  /** What else people call it. */
  also: readonly string[]
  /** Its postcodes, where the addresses name no region. */
  postcodes?: RegExp
}

/** By GeoNames' code. Saint-Martin and Saint-Barthélemy come before Guadeloupe, whose postcodes theirs are among. */
export const PARTS: Readonly<Record<string, Part>> = {
  MF: { country: 'FR', name: 'Saint-Martin', also: [], postcodes: /^97150/ },
  BL: { country: 'FR', name: 'Saint-Barthélemy', also: ['Saint Barts'], postcodes: /^97133/ },
  GP: { country: 'FR', name: 'Guadeloupe', also: [], postcodes: /^971/ },
  MQ: { country: 'FR', name: 'Martinique', also: [], postcodes: /^972/ },
  GF: { country: 'FR', name: 'Guyane', also: ['Guyane française', 'French Guiana'], postcodes: /^973/ },
  RE: { country: 'FR', name: 'La Réunion', also: ['Réunion', 'Ile de la Réunion'], postcodes: /^974/ },
  PM: { country: 'FR', name: 'Saint-Pierre-et-Miquelon', also: ['Saint Pierre and Miquelon'], postcodes: /^975/ },
  YT: { country: 'FR', name: 'Mayotte', also: [], postcodes: /^976/ },
  AX: { country: 'FI', name: 'Åland', also: ['Ahvenanmaa', 'Åland Islands'], postcodes: /^22/ },
  SJ: { country: 'NO', name: 'Svalbard', also: ['Svalbard and Jan Mayen'], postcodes: /^917/ },
  PR: { country: 'US', name: 'Puerto Rico', also: ['PR'] },
  VI: { country: 'US', name: 'U.S. Virgin Islands', also: ['Virgin Islands', 'VI'] },
  GU: { country: 'US', name: 'Guam', also: ['GU'] },
  MP: { country: 'US', name: 'Northern Mariana Islands', also: ['MP'] },
  AS: { country: 'US', name: 'American Samoa', also: ['AS'] },
}

/** The country the addresses of a GeoNames country are filed under: its own, but for a part of another. */
export const homeCountry = (code: string): string => PARTS[code]?.country ?? code

/** What a query can call the part, folded. */
export const partNames = (part: Part): string[] => [...new Set([part.name, ...part.also].map(foldText))]

/** What the part of `country` that `postcode` lies in is called, folded; nothing on the mainland. */
export function partNamesAt(country: string, postcode: string | null | undefined): string[] {
  if (!postcode)
    return []
  const part = Object.values(PARTS).find(p => p.country === country && p.postcodes?.test(postcode))
  return part ? partNames(part) : []
}
