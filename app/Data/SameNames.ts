/**
 * Telling places of one name apart (#377).
 *
 * With the villages in the index (#356), a name and a state often fit many
 * places: Austria has 4,762 that share both with another, and the list showed
 * them as equal lines. Such a place also shows its district, the way people
 * write it (`Hart, Weiz, Styria`), and is found by it. The best known of them
 * keeps its plain line: `Springfield, Illinois` is the city.
 */

import type { StreetImportDocument } from './StreetDocument'
import type { PlaceNames } from './PlaceNames'
import { foldText } from '../Search/normalize'

/** The kind of district, where the name says it and nobody writes it after a village. */
const KIND_BEFORE = /^(?:politischer bezirk|bezirk|wahlkreis|grad|općina|okres|comun[aă]|ora[şș]|municipiul|obshtina|gemeente|sveitarfélagið|town of|prov[ií]nc[a-z]+(?: (?:of|di|del|della|dell|de|du|van)(?= ))?) +/i
const KIND_AFTER = / (?:district|municipality|kommune)$/i

/** Kinds that belong to the name but are written small: `Vindelns kommun`, `powiat limanowski`, `Csornai járás`. */
const SMALL = /(?:^powiat(?= )|(?<= )(?:kommun|járás)$)/i

const LATIN = /^(?!.*\bNo\.)[\p{Script=Latin}\p{M}\p{P}\p{Zs}]+$/u

/** How a district is written behind a village, or undefined where its name is only a number (`Division No. 11`) or in another script. */
export function districtShown(name: string): string | undefined {
  // Galicia's own name of its province has the article in it: `Provincia da Coruña` is A Coruña.
  const shown = name.replace(/^Provincia da /, 'A ').replace(KIND_BEFORE, '').replace(KIND_AFTER, '').replace(SMALL, word => word.toLowerCase()).trim()
  return shown.length > 1 && LATIN.test(shown) ? shown : undefined
}

/** A district's name in its own country's language, as GeoNames writes it otherwise. */
export function districtName(name: string, names: PlaceNames | undefined, language: string | undefined): string | undefined {
  const own = language ? names?.display[language] : undefined
  return (own ? districtShown(own) : undefined) ?? districtShown(name)
}

/**
 * Gives every place whose name and region another place of its country shares
 * the district `districtOf` knows for it. The one with the highest importance
 * stays plain when no other has as much, and so does a district's own seat.
 * Returns how many places got one.
 */
export function tellApart(documents: readonly StreetImportDocument[], districtOf: (id: string) => string | undefined): number {
  const alike = new Map<string, StreetImportDocument[]>()
  for (const doc of documents) {
    if (doc.kind !== 'place')
      continue
    const key = `${doc.country}|${foldText(doc.d_locality)}|${foldText(doc.d_region)}`
    const group = alike.get(key)
    if (group) group.push(doc)
    else alike.set(key, [doc])
  }
  let told = 0
  for (const group of alike.values()) {
    if (group.length < 2)
      continue
    const top = Math.max(...group.map(doc => doc.importance))
    const known = group.filter(doc => doc.importance === top).length === 1
    for (const doc of group) {
      const district = districtOf(doc.id)
      const folded = district ? foldText(district) : ''
      if (!folded || folded === foldText(doc.d_locality) || folded === foldText(doc.d_region))
        continue
      if (!doc.region.includes(folded))
        doc.region.push(folded)
      if (known && doc.importance === top)
        continue
      doc.d_district = district
      told++
    }
  }
  return told
}
