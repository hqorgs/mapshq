/**
 * Codes of roads and building plots in capitals, as signs have them (#475).
 * Registers write a whole name in capitals, and setting it as a name made
 * `En 125` of Portugal's EN 125. Only what is shown changes.
 */

/** Per country, as they were set. Mallorca's `Ma-1015` and Menorca's `Me-7` are signed so. */
const CODES: Readonly<Record<string, RegExp>> = Object.fromEntries(Object.entries({
  // Estrada nacional, municipal and regional, caminho municipal, itinerário complementar and principal.
  PT: 'En|Em|Er|Cm|Ic|Ip',
  // Route départementale and nationale, chemin départemental and rural, voie communale, passage à niveau.
  FR: 'Rd|Rn|Cd|Cr|Vc|Pn',
  // The roads of Tenerife and Gran Canaria, then what building plans call their areas.
  ES: 'Tf|Gc|Ue|Ua|Pp|Ppi|Ppr|Sau|Sue|Sus|Zv',
  // Manitoba's provincial trunk highways and provincial roads.
  CA: 'Pth|Pr',
}).map(([country, codes]) => [country, new RegExp(`(?<![\\p{L}\\p{M}\\d'’.])(?:${codes})(?=[ -]?\\d)`, 'gu')]))

export function roadCodes(street: string, country: string): string {
  return CODES[country] ? street.replace(CODES[country], code => code.toUpperCase()) : street
}
