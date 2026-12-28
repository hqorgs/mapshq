/**
 * Mexico's rules for the streets that only INEGI's directory of businesses has
 * (#389, app/Data/MexicanBusinesses.ts), used by app/Data/UnlistedStreets.ts:
 * which words tell a street from another, which names are none, and how one is
 * shown. INEGI's register and its directory often write one street differently.
 */

import { foldText } from '../Search/normalize'

const set = (words: string): ReadonlySet<string> => new Set(words.split(' '))
/** Kinds of street, sides and titles: one source writes them, the other does not. */
const LOOSE = set('calle c avenida av ave boulevard blvd blvrd blv boulevar bulevar bulevard calzada calz privada priv pda prolongacion prol carretera carr camino andador and cerrada cda callejon cjon circuito retorno ampliacion autopista periferico viaducto libramiento norte nte sur oriente ote poniente pte esquina entre de del la las los el y o a en general gral licenciado lic doctor dr profesor profesora prof ingeniero ing coronel cnel capitan cap presidente pdte don')
/** A kind before the kind: `CALLE CARRETERA FEDERAL 45`, `AVENIDA AV MULTIPARQUE`. The register's import has the same kinds behind a `CALLE` (#352). */
const TWO_KINDS = /^(?:calle|avenida|boulevard|carretera(?= carr)|privada(?= p(?:riv|da))) (?=(av|avenida|blvr?d|boulevard?|bulevar|calzada|carretera|libramiento|periferico|privada|carr|priv|pda|prolongacion|andador|callejon|cerrada|(?<=calle )(?:paseo|camino|circuito|retorno|diagonal|eje|pasaje|vereda|brecha|viaducto|corredor|autopista))\.? \S)/i
const WRITTEN_OUT: Readonly<Record<string, string>> = { av: 'AVENIDA', blvd: 'BOULEVARD', blvrd: 'BOULEVARD', boulevar: 'BOULEVARD', bulevar: 'BOULEVARD', carr: 'CARRETERA', priv: 'PRIVADA', pda: 'PRIVADA' }
/** Short forms no first letters give away. */
const SHORT: Readonly<Record<string, string>> = { ma: 'maria', fco: 'francisco', gpe: 'guadalupe', sn: 'san', sta: 'santa', sto: 'santo' }
const CARDINALS = 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve treinta'.split(' ')
/** `Primera` and `1`; `Décima Primera` and `11`. */
const ORDINALS: Readonly<Record<string, number>> = { primera: 1, primer: 1, primero: 1, segunda: 2, segundo: 2, tercera: 3, tercer: 3, tercero: 3, cuarta: 4, cuarto: 4, quinta: 5, quinto: 5, sexta: 6, sexto: 6, septima: 7, septimo: 7, octava: 8, octavo: 8, novena: 9, noveno: 9, decima: 10, decimo: 10 }
/** What an establishment gives when it lies on no street with a name. */
const NO_STREET = /^(?:area|local|manzana|mza?|lote|lt|zona|interior|acceso|conocid[oa]|domicilio|kilometro|km|plaza comercial|centro comercial|mercado|estacionamiento|pasillo|unidad habitacional|sin|ningun[oa]?|rasgo)\b|(?:^| )(?:manzana o edificacion contigua|terreno baldio)$/

/** The words that tell a street from another, without kind, side and title: `Av. Lic. Benito Juárez Sur` is `benito juarez`. */
export function mexicanStreetWords(street: string): string[] {
  const out: string[] = []
  let ten = false
  for (const word of foldText(street).split(' ')) {
    if (!word || LOOSE.has(word))
      continue
    const n = ORDINALS[word] ?? (CARDINALS.indexOf(word) + 1 || undefined)
    // `Décima Primera` is one number.
    if (ten && n && ORDINALS[word] && n < 10)
      out[out.length - 1] = String(10 + n)
    else
      // `11A. Sur` and `1RA` are the eleventh and the first; `5B` is a street of its own.
      out.push(n ? String(n) : SHORT[word] ?? word.replace(/^(\d+)(?:a|o|ra|ro|da|do|ta|to)$/, '$1'))
    ten = n === 10 && word !== 'diez'
  }
  return out
}

/** The name to show: without a second kind before its own. */
export function mexicanStreetShown(street: string): string {
  const own = TWO_KINDS.exec(street.normalize('NFD').replace(/\p{M}/gu, ''))?.[1]?.toLowerCase()
  if (!own)
    return street
  const [, kind = '', rest = ''] = /^\S+ (\S+) (.*)$/.exec(street) ?? []
  return `${WRITTEN_OUT[own] ?? kind} ${rest}`
}

/** Whether a written name can be a street's own. */
export const namesMexicanStreet = (street: string): boolean =>
  !NO_STREET.test(foldText(street).replace(/^(?:calle|avenida|boulevard|privada|andador|prolongacion) /, '')) && mexicanStreetWords(street).some(word => word.length > 2 || /\d/.test(word))
