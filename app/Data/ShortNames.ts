/**
 * One street that a town's registers write with more of its name and with
 * less (#482), each with a part of the houses:
 *
 * - Greece has streets named after people with the first name, with its first
 *   letters and without: `Γεωργίου Μαρασλή`, `Γ. Μαρασλή`, `Μαρασλή`.
 * - The Balearic Islands' streets are there with the kind of street and
 *   without it, `Calle Martí Boneo` and `Martí Boneo`; so are Romania's.
 * - A street called after a day has its year or has not: `Place du 11
 *   Novembre 1918` and `Place du 11 Novembre`.
 *
 * Names alone do not say that they are one: the caller looks at where their
 * houses stand, and two first names beside one family name stay two streets.
 */

const words = (list: string): readonly string[] => list.split(' ')

/** First names as Greek streets have them, folded: in the genitive, and some as they are. */
const GREEK_FIRST: readonly string[] = words('achillea alexandrou alexiou anastasiou anagnosti andrea andreou angelou antoniou apostolou argyriou aristeidi aristeidou aristotelous athanasiou charalampou charilaou christou chrysanthou chrysostomou dimitri dimitriou dimosthenous dionysiou eleftheriou eleni elenis emmanouil evangelou evangelias fotiou georgiou gerasimou grigoriou iakovou ilia iliou ioanni ioannou iosif irakli irakleous kleanthous konstantinou kosma kosta kyriakou lampros lamprou lazarou leonida loukianou manoli marias markou michail michalaki miltiadi neofytou nikiforou nikita nikou nikolaou odyssea odysseos orestou panagi panagioti panagiotou pantelei panteli paraskeva pavlou perikli petrou polychroni sofias sokratous sotiri sotiriou spyridonos spyrou stamati stamatiou stavrou stefanou stylianou taki thanasi theodorou theofilou themistokli themistokleous thoma timoleontos tzavela vasili vasiliou vasileiou xenofontos zoi zois')
/** Shortened words before a Greek name that are no first name: saint, side street, square, great, old. */
const NO_FIRST = new Set(words('ag agi agias agiou ap apost ar arch eth ethn kap leof lof meg o od osiou oik par parod parodos pl plat plateia st str strat syn vas vasil tyf'))
/** `Ν. Σμύρνης` is New Smyrna, and no Nikolaos. */
const NEW_TOWN = new Set(words('alikarnassou artakis chalkidonas efesou erythraias filadelfeias ionias iraklitsas kallikrateias kallipolis kios kyzikou madytou makris moudanion orestiadas peramou poteidaias propontidas redestou silatas smyrnis trapezountas triglias zoumi'))

export interface PersonsName { family: string, first: string }

const isFirst = (word: string, behind: boolean): boolean => {
  if (NO_FIRST.has(word))
    return false
  // Behind a name, the first two letters count its streets: `Ιωνίας Β`.
  if (word.length <= 2 && behind && (word === 'a' || word === 'v'))
    return false
  return /^[a-z]+$/.test(word) && GREEK_FIRST.some(name => name === word || (word.length <= 6 && name.startsWith(word)))
}

/** The family name and what stands of the first name in a folded Greek street name; undefined for a name of another kind. */
export function personsName(name: string): PersonsName | undefined {
  const all = name.split(' ')
  if (all.length > 2)
    return undefined
  const whole = (word: string | undefined): word is string => word !== undefined && /^[a-z]{4,}$/.test(word) && !GREEK_FIRST.includes(word) && !NO_FIRST.has(word)
  const [one, two] = all as [string, string | undefined]
  if (two === undefined)
    return whole(one) ? { family: one, first: '' } : undefined
  if (whole(two) && isFirst(one, false))
    return one === 'n' && NEW_TOWN.has(two) ? undefined : { family: two, first: one }
  return whole(one) && isFirst(two, true) ? { family: one, first: two } : undefined
}

const sameFirst = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

/** The kinds of street a register leaves out, as they stand in a folded name; the first also stands before another kind, `Calle Senda X`. */
const KINDS: Readonly<Record<string, readonly string[]>> = {
  ES: words('calle avenida plaza paseo'),
  RO: words('strada bulevardul'),
}
/** What a Spanish or Romanian name starts with when it says what kind of street it is. */
const ANY_KIND = new Set(words('acceso acera aldea alameda andador apartado arroyo autopista autovia avda avenida avinguda baixada bajada barranco barriada barrio bloque caleya calle calleja callejon calzada cami camino camio campo can carrer carrera carretera carril caserio cl colonia complejo conjunto cortijo costa cuesta diseminado diseminados edificio entrada escalera estrada explanada finca glorieta grupo jardin jardines lugar masia mirador monte muelle nucleo parque partida pasadizo pasaje paseo passatge passeig patio pista placa placeta plaza plazuela poblado poligono praza prolongacion puerto puente rambla residencial rincon ronda rotonda rua ruta sector senda sendero son subida torrent transversal travesia travessera travessia urbanizacion vereda via vial aleea bulevardul calea drumul intrarea piata pasajul soseaua splaiul strada stradela cartier cartierul'))

/** The folded names a street called `name` without its kind may have with it. */
export function withKind(name: string, country: string): string[] {
  const kinds = KINDS[country]
  if (!kinds || !/[a-z]{3}/.test(name))
    return []
  const [first] = name.split(' ')
  // `Can Simó` and `Son Moix` are farms, with houses of their own.
  if (first === 'can' || first === 'son' || kinds[0] === first)
    return []
  return (ANY_KIND.has(first!) ? kinds.slice(0, 1) : kinds).map(kind => `${kind} ${name}`)
}

/**
 * The folded names a street is better shown by than by `name`: `Martí Boneo`
 * by Calle Martí Boneo, and `Calle Avenida Tío Pepe` by Avenida Tío Pepe.
 */
export function kindSpellings(name: string, country: string): string[] {
  const [first, second] = name.split(' ')
  const kinds = KINDS[country]
  if (!kinds)
    return []
  if (!ANY_KIND.has(first!))
    return withKind(name, country)
  return first === kinds[0] && second && ANY_KIND.has(second) ? [name.slice(first!.length + 1)] : []
}

const DATED = /^(.*\b\d{1,2} (?:de |di )?[a-z]{3,}(?: de)?) (?:18|19)\d\d$/

/** A folded name without the year behind its day; undefined where it has none. */
export const withoutYear = (name: string): string | undefined => DATED.exec(name)?.[1]?.replace(/ de$/, '')

export interface PlacedStreet<T> { name: string, addresses: number, at: T }

/**
 * The name each of a town's `streets` goes by, for those that go by another's:
 * the one with the most addresses. `beside` says whether most of the houses
 * of the first stand beside the second's.
 */
export function joinShortNames<T>(streets: ReadonlyArray<PlacedStreet<T>>, country: string, beside: (lesser: T, other: T) => boolean): Map<string, string> {
  const larger = (a: PlacedStreet<T>, b: PlacedStreet<T>): number => b.addresses - a.addresses || (a.name < b.name ? -1 : 1)
  const together = (a: PlacedStreet<T>, b: PlacedStreet<T>): boolean => larger(a, b) <= 0 ? beside(b.at, a.at) : beside(a.at, b.at)
  const groups: Array<Array<PlacedStreet<T>>> = []
  if (country === 'GR') {
    const people = streets.flatMap((street) => {
      const person = personsName(street.name)
      return person ? [{ street, ...person }] : []
    })
    for (const family of Map.groupBy(people, person => person.family).values()) {
      const named: Array<typeof family> = []
      // The longest first name first, so `Γ.` finds its Γεωργίου.
      for (const person of family.filter(({ first }) => first).sort((a, b) => b.first.length - a.first.length || larger(a.street, b.street))) {
        const fits = named.filter(group => group.some(other => together(person.street, other.street)))
        const same = fits.filter(group => group.every(other => sameFirst(person.first, other.first)))
        if (same.length === 1 && fits.length === 1)
          same[0]!.push(person)
        else
          named.push([person])
      }
      for (const bare of family.filter(({ first }) => !first)) {
        const fits = named.filter(group => group.some(other => together(bare.street, other.street)))
        if (fits.length === 1)
          fits[0]!.push(bare)
      }
      groups.push(...named.map(group => group.map(({ street }) => street)))
    }
  }
  const byName = new Map(streets.map(street => [street.name, street]))
  for (const street of streets) {
    const fits = withKind(street.name, country).flatMap(name => byName.get(name) ?? []).filter(other => together(street, other))
    if (fits.length === 1)
      groups.push([street, fits[0]!])
    const undated = byName.get(withoutYear(street.name) ?? '')
    if (undated && together(street, undated))
      groups.push([street, undated])
  }
  const joined = new Map<string, string>()
  for (const group of groups) {
    const [leader, ...others] = group.sort(larger)
    for (const { name } of others) {
      if (name !== leader!.name)
        joined.set(name, leader!.name)
    }
  }
  return joined
}
