/**
 * The region that closes an address, where it is written in a way the engine
 * would search by its letters (#455): the code of an Italian province, which
 * no record has, and an American state or Canadian province with dots.
 */
import type { Token, TokenizedQuery } from './types'
import { foldText } from '../normalize'
import { profileFor } from '../profiles'

/** The provinces of Italy by their code, each with its capitals: `Milano MI`, `Forlì FC` and `Cesena FC`. Since 2026 Sardinia has four of its old ones again. */
const ITALIAN_PROVINCES: Readonly<Record<string, string>> = {
  AG: 'Agrigento', AL: 'Alessandria', AN: 'Ancona', AO: 'Aosta', AP: 'Ascoli Piceno', AQ: 'L\'Aquila', AR: 'Arezzo', AT: 'Asti', AV: 'Avellino',
  BA: 'Bari', BG: 'Bergamo', BI: 'Biella', BL: 'Belluno', BN: 'Benevento', BO: 'Bologna', BR: 'Brindisi', BS: 'Brescia', BT: 'Barletta/Andria/Trani', BZ: 'Bolzano',
  CA: 'Cagliari', CB: 'Campobasso', CE: 'Caserta', CH: 'Chieti', CI: 'Carbonia/Iglesias', CL: 'Caltanissetta', CN: 'Cuneo', CO: 'Como', CR: 'Cremona', CS: 'Cosenza', CT: 'Catania', CZ: 'Catanzaro',
  EN: 'Enna', FC: 'Forlì/Cesena', FE: 'Ferrara', FG: 'Foggia', FI: 'Firenze', FM: 'Fermo', FR: 'Frosinone',
  GE: 'Genova', GO: 'Gorizia', GR: 'Grosseto', IM: 'Imperia', IS: 'Isernia', KR: 'Crotone',
  LC: 'Lecco', LE: 'Lecce', LI: 'Livorno', LO: 'Lodi', LT: 'Latina', LU: 'Lucca',
  MB: 'Monza', MC: 'Macerata', ME: 'Messina', MI: 'Milano', MN: 'Mantova', MO: 'Modena', MS: 'Massa/Carrara', MT: 'Matera',
  NA: 'Napoli', NO: 'Novara', NU: 'Nuoro', OG: 'Lanusei/Tortolì', OR: 'Oristano', OT: 'Olbia/Tempio Pausania',
  PA: 'Palermo', PC: 'Piacenza', PD: 'Padova', PE: 'Pescara', PG: 'Perugia', PI: 'Pisa', PN: 'Pordenone', PO: 'Prato', PR: 'Parma', PT: 'Pistoia', PU: 'Pesaro/Urbino', PV: 'Pavia', PZ: 'Potenza',
  RA: 'Ravenna', RC: 'Reggio Calabria', RE: 'Reggio Emilia', RG: 'Ragusa', RI: 'Rieti', RM: 'Roma', RN: 'Rimini', RO: 'Rovigo',
  SA: 'Salerno', SI: 'Siena', SO: 'Sondrio', SP: 'La Spezia', SR: 'Siracusa', SS: 'Sassari', SU: 'Carbonia', SV: 'Savona',
  TA: 'Taranto', TE: 'Teramo', TN: 'Trento', TO: 'Torino', TP: 'Trapani', TR: 'Terni', TS: 'Trieste', TV: 'Treviso',
  UD: 'Udine', VA: 'Varese', VB: 'Verbania', VC: 'Vercelli', VE: 'Venezia', VI: 'Vicenza', VR: 'Verona', VS: 'Sanluri/Villacidro', VT: 'Viterbo', VV: 'Vibo Valentia',
}

const PROVINCES: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(ITALIAN_PROVINCES).map(([code, capitals]) => [foldText(code), capitals.split('/').map(foldText)]))

/** What was typed for the region or the town, and what is read instead: nothing for a province's code. */
export interface ClosingRegion { typed: string, read: string }

export interface PlainRegion { query: TokenizedQuery, closing?: ClosingRegion }

const isIn = (country: string, countries: readonly string[] | undefined): boolean => !countries?.length || countries.includes(country)

const textOf = (tokens: readonly Token[]): string => tokens.map(token => token.text).join(' ')

const numbered = (tokens: readonly Token[]): Token[] => tokens.map((token, index) => ({ ...token, index }))

/** The query with the region that closes it as the records have it. Unchanged where the letters may be another word. */
export function plainRegion(query: TokenizedQuery, countries?: readonly string[]): PlainRegion {
  return withoutDots(query, countries) ?? withoutProvince(query, countries) ?? { query }
}

/** A folded query as `plainRegion` or `withTownInFull` read it. */
export function asRead(text: string, closing: ClosingRegion | undefined): string {
  const at = closing ? ` ${text} `.lastIndexOf(` ${closing.typed} `) : -1
  if (!closing || at < 0)
    return text
  return [text.slice(0, Math.max(0, at - 1)), closing.read, text.slice(at + closing.typed.length + 1)].filter(Boolean).join(' ')
}

/** `washington d.c.`, also before a postcode. Not `5th st n.e.`, a point of the compass. */
function withoutDots(query: TokenizedQuery, countries: readonly string[] | undefined): PlainRegion | undefined {
  const { tokens, raw } = query
  const at = tokens.findLastIndex((token, i) => i > 0 && token.text.length === 1 && tokens[i + 1]?.text.length === 1 && token.shape === 'word' && tokens[i + 1]!.shape === 'word')
  if (at < 1 || !tokens.slice(0, at).some(token => token.shape === 'word' && token.text.length > 1))
    return undefined
  const [first, second] = [tokens[at]!, tokens[at + 1]!]
  const code = first.text + second.text
  const known = ['US', 'CA'].some(country => isIn(country, countries) && profileFor(country)?.regionCodes.has(code))
  const after = tokens.slice(at + 2)
  if (!known || code === 'ne' || !after.every(token => /\d/.test(token.text)) || !new RegExp(`\\b${first.text}\\. ?${second.text}\\b`, 'i').test(raw))
    return undefined
  const joined: Token = { ...first, text: code, raw: code, partial: second.partial }
  return { query: { ...query, tokens: numbered([...tokens.slice(0, at), joined, ...after]) }, closing: { typed: `${first.text} ${second.text}`, read: code } }
}

/**
 * `via dante 5 20123 Milano MI` and `Milano (MI)`. The letters can also begin
 * a word, so they are the province only in brackets, in capitals or after its
 * capital, and only with a town before them: not in `via roma 5 san pi`, nor
 * in `via milano mi`, where the town is still to come.
 */
function withoutProvince(query: TokenizedQuery, countries: readonly string[] | undefined): PlainRegion | undefined {
  const { tokens, raw } = query
  const code = tokens.at(-1)
  const capitals = code && tokens.length > 1 ? PROVINCES.get(code.text) : undefined
  const profile = profileFor('IT')
  if (!code || !capitals || !profile || !isIn('IT', countries))
    return undefined
  const before = tokens.slice(0, -1)
  // The capital may be typed in another language: `milan mi`.
  const capitalWords = [3, 2, 1].find((count) => {
    const town = textOf(before.slice(-count))
    return count <= before.length && capitals.includes(profile.townNames.get(town) ?? town)
  })
  const isCapital = capitalWords !== undefined
  const street = before.slice(0, before.length - (capitalWords ?? 0))
  const lastNumber = before.findLastIndex(token => /\d/.test(token.text))
  const opensStreet = profile.streetTypes.has(before[0]!.text)
  // The street needs a name of its own, or the capital is that name.
  const hasTown = isCapital
    ? !opensStreet || street.length > 1
    : lastNumber >= 0 ? before.slice(lastNumber + 1).some(token => token.text.length > 1) : !opensStreet
  if (!hasTown)
    return undefined
  const inBrackets = new RegExp(`\\(\\s*${code.text}\\s*\\)?\\s*$`, 'i').test(raw)
  const inCapitals = code.raw === code.raw.toUpperCase() && (raw !== raw.toUpperCase() || before.some(token => /^\d{5}$/.test(token.text)))
  // In other countries `Paris TN` is a town in Tennessee.
  const isItalian = !!countries?.length || isCapital || before.some(token => /^\d{5}$/.test(token.text))
  if (!isCapital && !((inBrackets || inCapitals) && isItalian))
    return undefined
  return { query: { ...query, tokens: numbered(before), endsWithSpace: true }, closing: { typed: code.text, read: '' } }
}
