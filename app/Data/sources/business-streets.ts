/**
 * Streets and houses from business addresses, for countries without a street source (#323).
 *
 * Sweden, Hungary, Romania, Bulgaria, Ireland, Cyprus and Malta publish no register a build may
 * use (#27), so their towns were found and nothing in them. Overture's places theme (licence row S48) gives the
 * street address and point of businesses. Only streets with a business are known this way:
 * most of a town's main streets, few of its side streets.
 *
 * Read are the address line, the town, the postcode and the point, never a name, phone, website or
 * category. Records Foursquare contributed to are left out, and so is the share `bench:recall`
 * asks for (#319), as in `app/Data/BusinessHouses.ts` (#322). Closed ones count too (#382).
 *
 * People type these addresses, so they are cleaned before staging:
 *
 * - The line gives one number and one name (`readBusinessLine`). Parcel numbers, road kilometres,
 *   housing blocks and floors are no streets.
 * - A name needs a word for a street (`utca`, `Strada`, `-gatan`) or houses with two numbers.
 * - Spellings of one street become one by the search's own match key, and an initial becomes the
 *   name most streets of the country have there: `Kossuth L. u.` is Kossuth Lajos utca.
 * - Another name for a town becomes its usual one, and still finds it: `GOTHENBURG` is Göteborg. It
 *   is one when businesses all over the town use it; a suburb's name is used in one corner of it.
 *   So does a spelling with one mistake, `Solletuna`.
 * - A street two towns of one postcode have in one place is one, in the town that postcode is mostly
 *   used with: half of Kista's businesses write Stockholm. The other name still finds it (#478).
 * - A business far from its town, one on a point where a geocoder gave up (#392), and a number
 *   whose businesses lie apart, are left out.
 *
 * Every house is stored as approximate (`parcel`).
 */

import type { SourceRule } from './index'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { canonicalText } from '../../Search/CountryProfile'
import { displayCase } from '../../Search/displayCase'
import { foldText } from '../../Search/normalize'
import { profileFor } from '../../Search/profiles'
import phProfile from '../../Search/profiles/ph'
import { HELD_OUT } from '../bench/recall'
import { duckdbExec, duckdbRows } from '../duckdb'
import { boundsFilter, LOST_POINT_STREETS, LOST_POSTCODE_PLACES, overturePlacesPath } from '../Pois'
import { freshWriter } from '../sink'
import { quoteSql } from '../Staging'
import { readBack } from '../WrongLetters'

export const businessStreetsFile = (country: string): string => `business-streets-${country.toLowerCase()}.parquet`
export const BUSINESS_STREETS_VERSION_KEY = 'mapshq.business_streets.version'

/** The columns `prepareBusinessStreets` writes and `business-streets.sql` reads. */
export const BUSINESS_STREETS_INPUT_COLUMNS: Readonly<Record<string, string>> = {
  source_id: 'VARCHAR',
  country: 'VARCHAR',
  locality: 'VARCHAR',
  postal_city: 'VARCHAR',
  postcode: 'VARCHAR',
  street: 'VARCHAR',
  street_alt: 'VARCHAR',
  number: 'VARCHAR',
  lat: 'DOUBLE',
  lon: 'DOUBLE',
}

/** A business farther than this from the middle of its town's businesses is misplaced or names another town. */
const TOWN_KM = 40
/** Businesses at one number farther apart than this say nothing about where it is. */
const TOGETHER_M = 150
/** A street in Latin letters this near the one of its name and another type is that one. */
const ONE_NAME_M = 1000
/**
 * Another name for a town is used in this many of its postcodes at least, and its businesses lie as
 * far apart as this share of the town's, around the same middle.
 */
const OTHER_NAME = { postcodes: 10, spread: 0.5 }
/** A spelling with one mistake is one when this many times its businesses spell the town right. */
const MISSPELT_TIMES = 10
/** Where a postcode has one post town, and two names for it in an address are the town and a part of it or a neighbour across the street. */
const ONE_POST_TOWN = ['SE', 'HU', 'RO', 'BG', 'CY', 'MT']
/** The parts of a street that two towns of one postcode have lie no farther apart than this. Villages have a street of one name each. */
const ONE_STREET_M = 500
/** A town with this many streets has none of its own name: `Budapest 12` leaves the street out. A village without streets is addressed so. */
const TOWN_STREETS = 10

/** A pattern of whole words; `\b` takes `ă` or `ö` for the end of one. */
const words = (list: string): RegExp => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'u')

interface StreetRules {
  /** Whether the house number comes before the street. */
  numberFirst?: boolean
  /** Whether a name starts with the word for a street, which many leave out. */
  typeFirst?: boolean
  /** A name with this is a street, whatever its houses. Tested on the lower-case name. */
  street: RegExp
  /** A name with this is none. */
  never: RegExp
  /** Abbreviations written out, so the shown name is the one on the street sign. */
  writtenOut: ReadonlyArray<readonly [RegExp, string | ((found: string) => string)]>
  /** Whether many write the town after the street without a comma, and no house has four digits. */
  townAfter?: boolean
  /** One spelling for the ways a street, and a town, are written; the search's own match key without it. */
  streetKey?: (street: string) => string
  townKey?: (town: string) => string
  /** Another name of a town that people type. */
  otherTownName?: (town: string) => string | null
  /** What a postcode looks like without spaces; none where it says nothing about the town. */
  postcode?: RegExp
}

/** Streets, roads and squares end in one of these in Ireland. */
const IRISH_TYPES: ReadonlyArray<readonly [RegExp, string]> = ([
  ['St', 'Street'], ['Rd', 'Road'], ['Ave', 'Avenue'], ['Ln', 'Lane'], ['Dr', 'Drive'], ['Pl', 'Place'], ['Sq', 'Square'], ['Tce|Terr?', 'Terrace'], ['Ct', 'Court'],
  ['Cres', 'Crescent'], ['Gdns', 'Gardens'], ['Pk', 'Park'],
] as const).map(([short, long]) => [new RegExp(`(?<=\\S )(?:${short})\\.?(?= (?:Upper|Lower|North|South|East|West|N|S|E|W)$|$)`, 'i'), long] as const)

/** `S Circular Road`, `William Street S`. */
const IRISH_SIDES: ReadonlyArray<readonly [RegExp, string]> = (['North', 'South', 'East', 'West'] as const).flatMap(side => [
  [new RegExp(`^${side[0]}\\.?(?= \\S+ )`, 'i'), side], [new RegExp(`(?<= )${side[0]}\\.?$`, 'i'), side],
] as const)

/** Bulgarian in Latin letters as road signs write it, by the Transliteration Act of 2009. */
const BULGARIAN: Readonly<Record<string, string>> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a', ь: 'y', ю: 'yu', я: 'ya',
}

export function bulgarianInLatin(text: string): string {
  return text.replace(/\p{Script=Cyrillic}+/gu, word => word.replace(/ия$/u, 'ia').replace(/ИЯ$/u, 'IA').replace(/./gu, (letter) => {
    const latin = BULGARIAN[letter.toLowerCase()]
    if (latin === undefined)
      return letter
    return letter === letter.toLowerCase() ? latin : latin.charAt(0).toUpperCase() + latin.slice(1)
  }))
}

/** One spelling for the ways a Bulgarian name is written in either alphabet: `Щъркел`, `Shtarkel`, `Shturkel`. */
const bulgarianKey = (text: string): string => foldText(bulgarianInLatin(text)).replace(/ks/g, 'x').replace(/ou|w/g, 'u').replace(/iya|ija|iia/g, 'ia').replace(/alexander/g, 'alexandar').replace(/[yj]/g, 'i').replace(/i+/g, 'i').replace(/[ua]/g, 'a')

type Rewrites = ReadonlyArray<readonly [RegExp, string]>
const rewritten = (text: string, rules: Rewrites): string => rules.reduce((name, [found, one]) => name.replace(found, one), text)

/** What a Bulgarian street's name has in Latin letters where the Act has another, folded: titles cut short or in English, `ц` as `tz` or `c`, `х` as `kh`, `ъ` as `y` (#459). */
const BULGARIAN_SPELLINGS: Rewrites = [
  [/\b(?:d r|dr|doctor)\b/g, 'doktor'], [/\bprof(?:essor)?\b/g, 'profesor'], [/\b(?:inzh|ing|injener)\b/g, 'inzhener'], [/\bgen\b/g, 'general'], [/\bpolk\b/g, 'polkovnik'],
  [/\bakad\b/g, 'akademik'], [/\b(?:arh|arch|architect)\b/g, 'arhitekt'], [/\bpor\b/g, 'poruchik'], [/\bkap\b/g, 'kapitan'],
  [/\b(\d+) ?(?:ti|ta|ma|ra|ri|tri|mi|vi|th|st|nd|rd)\b/g, '$1'], [/\bseptember\b/g, 'septemvri'], [/\bmarch\b/g, 'mart'],
  [/\beurop[ae]\b/g, 'evropa'], [/\bprague\b/g, 'praga'], [/\bmacedonia\b/g, 'makedonia'], [/\bpeter\b/g, 'petar'],
  // Saints, and people whose own spelling is not how Bulgarian writes them.
  // `Ст.` is no saint but Стефан or Стара, so `St.` is one before a saint's name only.
  [/\bst(?= (?:st|saint|sveti|[kc][iy]ril|[kc]liment|ivan rilski|nikola|george?i?|sofia)\b)/g, 'sv'], [/\b(?:sv|sveti|saint)\b(?: (?:sv|sveti|st|saint)\b)*/g, 'sv'], [/\bsv (?=ote[tc]?[sz]? pais)/g, ''], [/\band\b/g, 'i'], [/\bcyril\b/g, 'kiril'], [/\bmethodius\b/g, 'metodiy'],
  [/\bking\b/g, 'tsar'], [/\bknyagina\b/g, 'knyaginya'], [/\bluisa\b/g, 'luiza'], [/\bgladstone\b/g, 'gladston'], [/\bfrederic joliot curie\b/g, 'frederik zholio kyuri'], [/\bjames bourchier\b/g, 'dzheyms baucher'],
  [/\bbuxton brothers\b/g, 'bratya bakston'], [/\blincoln\b/g, 'linkaln'], [/\bfridtjof\b/g, 'frityof'], [/\blouis\b/g, 'lui'], [/\beyer\b/g, 'ayer'], [/\bpasteur\b/g, 'pastyor'],
  [/\blajos kossuth\b/g, 'layosh koshut'], [/\bsandor petofi\b/g, 'shandor petyofi'], [/\bjerusalem\b/g, 'yerusalim'], [/\bda vinci\b/g, 'da vinchi'], [/\b(?:george|dzhordzh) (?:washington|vashington)\b/g, 'georg vashington'],
  [/\bcharles champeaux\b/g, 'sharl shampo'], [/\bchristopher columbus\b/g, 'hristofor kolumb'], [/\bmickiewicz\b/g, 'mitskevich'], [/\bjawaharlal\b/g, 'dzhavaharlal'], [/\bvictor hugo\b/g, 'viktor yugo'],
  [/\bcar\b/g, 'tsar'], [/ca\b/g, 'tsa'], [/c(?=[ei]|\b)/g, 'ts'], [/tz/g, 'ts'], [/kh/g, 'h'], [/ct/g, 'kt'], [/dj/g, 'dzh'], [/(?<=[bcdfghklmnprstvz])y(?=[bcdfghklmnprstvz])/g, 'a'],
]
const bulgarianStreetKey = (street: string): string => bulgarianKey(rewritten(foldText(bulgarianInLatin(street)), BULGARIAN_SPELLINGS)).replace(/([a-z])\1+/g, '$1')

/** One spelling for the ways a Greek name is written in either alphabet: `Αγίας Φυλάξεως`, `Ayias Phylaxeos`. */
const greekKey = (text: string): string => foldText(text)
  .replace(/\b(?:agi|ayi|ai)(?=[aou])/g, 'agi').replace(/ph/g, 'f').replace(/ch/g, 'h').replace(/c/g, 'k').replace(/oy\b/g, 'ou').replace(/ou/g, 'u').replace(/\b(a|e)[fv](?=[a-z])/g, '$1u').replace(/[eo]i/g, 'i').replace(/a[ie]/g, 'e').replace(/ks/g, 'x').replace(/w/g, 'o').replace(/[yj]/g, 'i')
  .replace(/mp/g, 'b').replace(/nt/g, 'd').replace(/gk|gg/g, 'g').replace(/([a-z])\1+/g, '$1')

/** Dates in English or the other way round, and streets with an English name beside the Greek one, folded (#459). */
const CYPRIOT_SPELLINGS: Rewrites = [
  [/\btombs of (?:the )?kings\b/g, 'tafon ton vasileon'], [/\bcoral bay\b/g, 'kolpou ton korallion'],
  [/\b(\d+) ?(?:th|st|nd|rd|is|hs|i)\b/g, '$1'], [/\b(april|march|october|july)\s(\d+)\b/g, '$2 $1'],
  [/\bapril\b/g, 'apriliou'], [/\bmarch\b/g, 'martiou'], [/\boctober\b/g, 'oktovriou'], [/\bjuly\b/g, 'iouliou'],
  [/\b(?:john|tzon|j) (?:f )?ken+en?[dt][iy]\b/g, 'kennedy'], [/\bstrovolos\b/g, 'strovolou'], [/\b(?:limassol|lemesos)\b/g, 'lemesou'], [/\blarnaca\b/g, 'larnakos'], [/\bstadium\b/g, 'stadiou'],
  [/\bhermes\b/g, 'ermou'], [/\bledras?\b/g, 'lidras'], [/\bdem(?:ocracy|[ok]+ratias)\b/g, 'dimokratias'], [/\bdiagoras\b/g, 'diagorou'], [/\bkanaris\b/g, 'kanari'],
]

/** Most Cypriots leave the word for a street out, and write Archbishop Makarios III in many ways. */
const cypriotStreetKey = (street: string): string => greekKey(rewritten(foldText(street), CYPRIOT_SPELLINGS)
  .replace(/\b(?:odos|leoforos|leof|street|str|st|avenue|ave|av|road|rd)\b/g, ' ').replace(/\barch(?:iep|bishop)?\b/g, 'archiepiskopou').replace(/\bmakarios\b/g, 'makariou').replace(/\bfragklinou\b/g, 'franklin').replace(/\broosevelt\b/g, 'rousvelt').replace(/\biii\b/g, 'g').replace(/\bii\b/g, 'b').replace(/\s+/g, ' ').trim())

/** Names in English that are more than the Greek one in Latin letters. */
const CYPRIOT_TOWNS: Readonly<Record<string, string>> = { 'Λευκωσία': 'Nicosia', 'Λεμεσός': 'Limassol', 'Λάρνακα': 'Larnaca', 'Πάφος': 'Paphos', 'Αμμόχωστος': 'Famagusta', 'Κερύνεια': 'Kyrenia', 'Αγία Νάπα': 'Ayia Napa' }
const CYPRIOT_KEYS = new Map(Object.entries(CYPRIOT_TOWNS).map(([greek, english]) => [greekKey(english), greekKey(greek)]))
const cypriotTownKey = (town: string): string => CYPRIOT_KEYS.get(greekKey(town)) ?? greekKey(town)
const MALTESE_TOWNS: Readonly<Record<string, string>> = { 'San Ġiljan': 'St Julian\'s', 'San Pawl il-Baħar': 'St Paul\'s Bay', 'Birgu': 'Vittoriosa', 'Bormla': 'Cospicua', 'Isla': 'Senglea' }

/** Many Maltese towns are written with an article or `Ħal`: `Ħaż-Żabbar`, `Il-Ħamrun`, `Tal-Pietà`, `Tas-Sliema`; and some with `St`. */
const malteseTownKey = (town: string): string => foldText(town).replace(/^(?:ha[lzstd]|h|i?[lzsnxrtd]|ta[lszxrntd]?)\s(?=[a-z]{3})(?!xbiex)/, '').replace(/^sta?\s(?=venera|lucija)/, 'santa ')

/** Streets, roads, avenues and Filipino street types in the Philippines (#406). */
const PH_TYPES: ReadonlyArray<readonly [RegExp, string]> = ([
  ['St', 'Street'], ['Rd', 'Road'], ['Ave|Av', 'Avenue'], ['Blvd|Bvd', 'Boulevard'], ['Dr', 'Drive'],
  ['Ln', 'Lane'], ['Pl', 'Place'], ['Ct', 'Court'], ['Cir', 'Circle'], ['Ter|Terr', 'Terrace'],
  ['Pkwy|Pky', 'Parkway'], ['Hwy|Hi-?way|Hway', 'Highway'], ['Expy|Expwy', 'Expressway'], ['Ext|Extn', 'Extension'],
  ['Subd', 'Subdivision'], ['Vil|Vill', 'Village'], ['Cmpd|Cpd', 'Compound'], ['Kly', 'Kalye'],
] as const).map(([short, long]) => [new RegExp(`(?<=\\S )(?:${short})\\.?(?= (?:Ext(?:ension)?\\.?|cor\\.?|corner|North|South|East|West|N|S|E|W)(?:\\s|$)|$)`, 'gi'), long] as const)

/** Everyday Philippine city aliases normalized on business records. */
const PH_TOWN_ALIASES: Readonly<Record<string, string>> = {
  qc: 'Quezon City',
  'q c': 'Quezon City',
  bgc: 'Taguig',
  'bonifacio global city': 'Taguig',
  'fort bonifacio': 'Taguig',
  'makati city': 'Makati',
  'taguig city': 'Taguig',
  'pasig city': 'Pasig',
  'city of manila': 'Manila',
  maynila: 'Manila',
  'mandaluyong city': 'Mandaluyong',
  'pasay city': 'Pasay',
  'paranaque city': 'Parañaque',
  'las pinas city': 'Las Piñas',
  'muntinlupa city': 'Muntinlupa',
  'marikina city': 'Marikina',
  'caloocan city': 'Caloocan',
  'valenzuela city': 'Valenzuela',
  'san juan city': 'San Juan',
  'malabon city': 'Malabon',
  'navotas city': 'Navotas',
  cebu: 'Cebu City',
  davao: 'Davao City',
  iloilo: 'Iloilo City',
  zamboanga: 'Zamboanga City',
  'baguio city': 'Baguio',
  'bacolod city': 'Bacolod',
  cdo: 'Cagayan de Oro',
  'cagayan de oro city': 'Cagayan de Oro',
  gensan: 'General Santos',
  'general santos city': 'General Santos',
}

/** Normalize Philippine paired initials (`J.P.` -> `JP`) and expressway acronyms so business records merge into one street (#406). */
const phStreetKey = (street: string): string => canonicalText(street, phProfile)
  .replace(/^epifanio de los santos(?: ave)?\b/, 'edsa')
  .replace(/^north luzon expy\b/, 'nlex')
  .replace(/^south luzon expy\b/, 'slex')
  .replace(/^([a-z]) ([a-z]) (?=[a-z]{2})/, '$1$2 ')

const RULES: Readonly<Record<string, StreetRules>> = {
  SE: {
    street: /(?:gatan?|vägen|väg|gränd(?:en)?|torg(?:et)?|allén?|stigen|stig|backen|leden|plan(?:en)?|platsen?|plats|kajen|gången|esplanaden|kroken|ringen|strand|hamnen|parken|svängen|slingan|bron)$/u,
    never: words('e\\d+|box|hus|plan \\d|våning'),
    writtenOut: [[/(?<=\p{L})v\.$/iu, 'vägen'], [/(?<=\p{L})g\.$/iu, 'gatan']],
    postcode: /^\d{5}$/,
  },
  HU: {
    street: /(?:^|\s)(?:utca|út|útja|útfél|tér|tere|körút|köz|sor|sétány|fasor|sugárút|rakpart|lakótelep|dűlő|liget|lejtő|lépcső|part|udvar|park|kert|gát|árok|körtér)$/u,
    never: words('hrsz|helyrajzi|km|pf|emelet|épület|külterület|tanya'),
    writtenOut: [[/\s*\bu\.?$/iu, ' utca'], [/(?<=\s)krt\.?$/iu, 'körút'], [/(?<=\s)stny\.?$/iu, 'sétány'], [/(?<=\s)sgrt\.?$/iu, 'sugárút'], [/(?<=\s)ltp\.?$/iu, 'lakótelep'], [/(?<=\s)rkp\.?$/iu, 'rakpart'], [/(?<=\s)ut$/iu, 'út'], [/(?<=\s)ter$/iu, 'tér']],
    postcode: /^\d{4}$/,
  },
  RO: {
    typeFirst: true,
    street: /^(?:strada|bulevardul|calea|șoseaua|piața|aleea|drumul|intrarea|splaiul|prelungirea|fundătura|pasajul|ulița)\s/u,
    never: new RegExp(`${words('(?:dn|dj|dc|e)\\s?\\d+\\p{L}?|dn|dj|dc|km|bloc|bl|nr|ap|sc|et|etaj|jud|parter').source}|^(?:sat|com|comuna)(?!\\p{L})|\\.\\d`, 'u'),
    writtenOut: [
      [/^str\b\.?\s*(?=\S)/iu, 'Strada '], [/^(?:bd|bdul|b-dul|bvd|blvd|bulevard|bul)\b\.?\s*(?=\S)/iu, 'Bulevardul '], [/^(?:[sșş]os|soseaua|şoseaua)\b\.?\s*(?=\S)/iu, 'Șoseaua '],
      [/^Strada (?=(?:calea|pia[tțţ]a|bulevardul|aleea|[sșş]oseaua)\s)/iu, ''], [/^cal\b\.?\s*(?=\S)/iu, 'Calea '], [/^(?:p-?[tțţ]a|piata|piaţa)\b\.?\s*(?=\S)/iu, 'Piața '], [/^al\b\.?\s*(?=\S)/iu, 'Aleea '], [/^spl\b\.?\s*(?=\S)/iu, 'Splaiul '], [/^intr\b\.?\s*(?=\S)/iu, 'Intrarea '],
      // The main street of hundreds of villages, and many leave its `n` out.
      [/(?<!\p{L})pricipal[aă]$/iu, 'Principală'],
    ],
    postcode: /^\d{6}$/,
  },
  BG: {
    typeFirst: true,
    street: /^(?:улица|булевард|площад|ulitsa|bulevard|ploshtad)\s/u,
    never: /(?:^|\s)(?:(?:ж\.? ?к|zh\.? ?k|g\. ?k)\.(?=\p{L})\p{L}*|жк\.?|ж-к|ж\.к\.?|g\.k\.?|кв\.?|квартал|блок|blok|бл\.?|вх\.?|ет\.?|мол|zh\.?k\.?|kv\.?|bl\.?|km|км|lane)(?=\s|$)|^(?:гр\.|град|село|с\.|gr\.)|^(?:магазин|офис|кантора|зала|каб|ателие|сграда|magazin|ofis|kantora|zala|kab|atelie|nivo|studio|kashta|sgrada|block|building|terminal|unnamed)(?=[\s.]|$)/u,
    writtenOut: [
      // `ulitsaIglika`, `Ulista Neptun`, `utilisa Trakia`.
      [/^(?:[Uu](?:litsa|lista|tilisa|lisa|litza|litca))(?=\p{Lu})/u, 'Улица '], [/^(?:ul[itscz]{2,5}a|utilisa)\s+/iu, 'Улица '], [/^[Bb]ulevard(?=\p{Lu})/u, 'Булевард '],
      [/^(?:ул|ul)\.?\s*(?=[\s"„“”«\p{L}])(?!ица|itsa|ica)/iu, 'Улица '], [/^(?:ulitsa|ulica)\s+/iu, 'Улица '], [/^(?:бул|bul|blvd|boulevard|bulevard)\.?\s+/iu, 'Булевард '], [/^бул\.(?=\p{L})/iu, 'Булевард '],
      [/(?<=\s)(?:свети св\.|св\.\s?св\.|св\.\s?свети)\s*/iu, 'Св. св. '], [/^(?:пл|pl)\.?\s+/iu, 'Площад '], [/^(?:ploshtad)\s+/iu, 'Площад '], [/^(.+?)\s+(?:st|str|street)\.?$/iu, 'Улица $1'], [/^(.+?)\s+(?:blvd|boulevard)\.?$/iu, 'Булевард $1'], [/^(.+?)\s+(?:sq|square)\.?$/iu, 'Площад $1'], [/^(.+?)\s+(?:rd|road|wy|way|ln|dr|hwy)\.?$/iu, '$1'], [/^(.+?)\s+улица$/iu, 'Улица $1'],
    ],
    postcode: /^\d{4}$/,
    streetKey: bulgarianStreetKey,
    townKey: bulgarianKey,
    otherTownName: bulgarianInLatin,
  },
  CY: {
    townAfter: true,
    street: /^(?:οδός|λεωφόρος|πλατεία|odos|leoforos)\s|\s(?:street|avenue|road|square|sokak|sokağı|caddesi|bulvarı|yolu)$/u,
    never: words('[abeαβε]\\d+|shops?|floor|block|flat|office|ofis|cent(?:er|re)|building|house|complex|court|plaza|mall|apt|apartments?|apartmanı|sitesi|bölgesi|industrial|km|no|nu|box|διαμ|όροφος|κατάστημα|κτίριο|βιομηχανική|περιοχή'),
    writtenOut: [
      [/^(?:οδος|οδ\.)\s+/iu, 'Οδός '], [/^(?:λεοφώρος|λεωφορος|λεωφ\.?),?\s+/iu, 'Λεωφόρος '], [/(?<=\s)(?:str?|street)\.?$/iu, 'Street'], [/(?<=\s)(?:ave?|avenue)\.?$/iu, 'Avenue'], [/(?<=\s)(?:rd|road)\.?$/iu, 'Road'],
      [/(?<=\s)(?:cad|cd|caddesi)\.?$/iu, 'Caddesi'], [/(?<=\s)(?:sok|sk|sokak)\.?$/iu, 'Sokak'], [/^Οδός\s+(?=\S)/u, ''],
    ],
    postcode: /^\d{4}$/,
    streetKey: cypriotStreetKey,
    townKey: cypriotTownKey,
    otherTownName: town => CYPRIOT_TOWNS[town] ?? null,
  },
  MT: {
    numberFirst: true,
    townAfter: true,
    street: /^(?:triq|sqaq|pjazza|misraħ|vjal|dawret|ix-xatt|xatt|telgħet|daħlet)[\s-]|\s(?:street|road|avenue|square|lane|strand|hill|promenade|terrace|steps|wharf|waterfront)$/u,
    never: new RegExp(`${words('no|unit|floor|level|suite|shops?|block|blk|flat|cent(?:er|re)|business|industrial|complex|estate|building|house|court|apartments?|hotel|zone|park|snc|l/o').source}|^[a-z]{3}$`, 'u'),
    // `Triq Ix - Xatt`, `Triq Il Kbira`: the article is a small word tied to the next.
    writtenOut: [[/^triq\s/iu, 'Triq '], [/(?<=\s)(?:il|ix|is|it|iz|iż|iċ|ic|id|in|ir|l)(?:\s*-\s*|\s+)(?=\p{L})/giu, found => `${found.replace(/[\s-]/g, '').toLowerCase()}-`], [/\s*-\s*(?=\p{L})/gu, '-'], ...IRISH_TYPES],
    postcode: /^[A-Z]{3}\d{4}$/,
    townKey: malteseTownKey,
    otherTownName: town => MALTESE_TOWNS[town] ?? null,
  },
  IE: {
    numberFirst: true,
    street: /\b(?:street|road|avenue|lane|drive|place|square|terrace|court|crescent|gardens|quay|mall|parade|row|hill|green|grove|close|walk|bridge|sráid|bóthar)(?:\s(?:upper|lower|north|south|east|west|n|s|e|w))?$/u,
    never: /\b(?:no|unit|floor|suite|block|centre|center|business|industrial|retail|shopping|estate|building|house(?! (?:road|street|lane|hill|square)$)|km|co)\b/u,
    writtenOut: [[/\s+unit$/i, ''], ...IRISH_TYPES, ...IRISH_SIDES],
  },
  PH: {
    numberFirst: true,
    street: /(?:^(?:kalye|kalsada|daan|daang|eskinita|calle|avenida|paseo|plaza|camino)\s|^(?:road|street|avenue)\s+\d+\b|\b(?:street|road|avenue|boulevard|drive|lane|place|court|circle|terrace|parkway|highway|expressway|extension|subdivision|village|compound|circumferential|edsa|nlex|slex|sctex|tplex|calax|c-?[1-6]|r-?\d{1,2})(?:\s(?:extension|north|south|east|west|n|s|e|w))?$)/u,
    never: /(?:^(?:brgy|bgy|barangay|cor\.?|corner)\b|\b(?:unit|floor|flr|bldg|building|room|rm|suite|ste|stall|kiosk|tower|level|mall|po\s?box|p\.o\.)\b)/u,
    writtenOut: [
      [/^(?:kly|kalye)\.?\s+/iu, 'Kalye '],
      [/\bcor\.?\s+/giu, 'cor. '],
      [/\bsta\.?\s+/giu, 'Santa '],
      [/\bsto\.?\s+/giu, 'Santo '],
      [/\bnat'?l\.?\s+/giu, 'National '],
      ...PH_TYPES,
    ],
    postcode: /^(?:[1-8]\d{3}|9[0-7]\d{2}|980\d|981[01])$/,
    streetKey: phStreetKey,
    townKey: town => foldText(PH_TOWN_ALIASES[foldText(town)] ?? town),
  },
}

export const BUSINESS_STREET_COUNTRIES: readonly string[] = Object.keys(RULES)
export const businessStreetSlug = (country: string): string => `overture-business-${country.toLowerCase()}`
export const BUSINESS_STREET_SLUGS: readonly string[] = BUSINESS_STREET_COUNTRIES.map(businessStreetSlug)

export function businessStreetRules(country: string): SourceRule[] {
  const code = country.toUpperCase()
  return code in RULES ? [{ pattern: `places/${code.toLowerCase()}`, slug: businessStreetSlug(code) }] : []
}

const CYRILLIC = /\p{Script=Cyrillic}/u
/** The alphabet of the street sign, where people also write in Latin letters. */
const OWN_ALPHABET = /[\p{Script=Cyrillic}\p{Script=Greek}]/u
/** The countries it is their own of. In the others a few businesses write Arad as `Арад` (#421). */
const WITH_OWN_ALPHABET = ['BG', 'CY', 'GR']

const profileOf = (country: string) => profileFor(country) ?? (country === 'PH' ? phProfile : undefined)!
/** What a street's spellings share: those with one key in one town are one street. */
export const matchKey = (country: string, street: string): string => RULES[country]!.streetKey?.(street) ?? canonicalText(street, profileOf(country))
const townKey = (country: string, town: string): string => RULES[country]!.townKey?.(town) ?? foldText(town)

const NUMBER = String.raw`\d{1,4}(?:\s?(?:bis|\p{L})(?!\p{L}))?`
/** Before a street, an `S` set apart is the street's: `461 S Circular Rd` is 461. */
const NUMBER_CLOSE = String.raw`\d{1,4}(?:\p{L}(?!\p{L})|\s(?![NSEW]\b)[A-Z](?!\p{L}))?`
/** What may follow the number: a floor, staircase, block or flat, or the postcode and town. */
const AFTER_NUMBER = String.raw`(?:\s*[,;/(&+].*|\s*[-–]\s?(?:\d|\p{L}(?!\p{L})).*|\s*[-–]$|\s+(?:[IVX]+\.|(?:fszt?|em|emelet|ép|üzlet|et|etaj|ap|bl|bloc|sc|parter|вх|ет|ап|офис|бл)(?!\p{L})|\d{3}\s?\d{2}\s\p{L}).*)`
/** `Storgatan 12 B`, `Fő u. 5-7.`, `Str. Unirii nr. 4, bl. 2`, `ул. Тракия №9`. A name may end in a year: `Bulevardul 1 Decembrie 1918 112`. */
const NUMBER_LAST = new RegExp(String.raw`^([^,;]*?(?:[^\d,;\s]|\s(?:18|19|20)\d\d))[\s,]*?(?:[\s,]+|(?<=\.)|(?=№))(?:(?:nr|no|n|№|szám|номер|num[aă]r(?:ul)?)\.?\s?)?(${NUMBER})\.?${AFTER_NUMBER}?$`, 'iu')
/** `21, Snickarvägen`, `37 ул. Битоля`: written the other way round. */
const NUMBER_BEFORE = new RegExp(String.raw`^(${NUMBER_CLOSE})(?:\s?[-–/]\s?\d{1,4}\p{L}?)?,?\s+([^\d,;]*\p{L}[^\d,;]*)$`, 'iu')
/** `Unit 3, 12a High Street, Naas`: the number and name after a comma or at the start. */
const NUMBER_FIRST = new RegExp(String.raw`(?:^|[,;]\s?)(${NUMBER_CLOSE})(?:\s?[-–/&]\s?\d{1,4}\p{L}?)?,?\s+([^,;\d]*\p{L}[^,;\d]*)`, 'iu')
/** Philippine number-first lines keep single-letter street initials (`123 A Bonifacio Ave`, `45 P Burgos St`) separate from the house number, allow `#`/`No.` markers, leading floors/units, `Blk`/`Lot` with optional `Phase`, and numbered roads/intersections (#406). */
const PH_NUMBER_CLOSE = String.raw`\d{1,4}(?:-?\p{L}(?!\p{L}))?`
const PH_LEADING_PREFIX = /^(?:(?:g|ug|lg|m|\d{1,2})\s?\/\s?f\.?|\d{1,2}f\.?|(?:\d{1,2}(?:st|nd|rd|th)|ground|mezzanine|(?:lower|upper)\s+ground)\s+(?:flr|floor)\.?|(?:unit|suite|ste|rm|room|door|stall|kiosk|bldg|building)\.?\s*#?[a-z0-9][a-z0-9-]{0,5})[\s,]+(?=(?:#\s*|no\.?\s+)?\d|(?:blk|block|b|lot|lt)\.?[\s-]*\d|(?:g|ug|lg|m|\d{1,2})\s?\/\s?f|\d{1,2}f\b|\d{1,2}(?:st|nd|rd|th)\s+(?:flr|floor)\b)/iu
const PH_PHASE = String.raw`(?:,?\s*(?:phase|ph\.?)\s*\d{1,3}[a-z]?)?`
const PH_NUMBER_FIRST = new RegExp(String.raw`(?:^|[,;]\s?)(?:#\s*|no\.?\s+)?(${PH_NUMBER_CLOSE})(?:\s?[-\u2013/&]\s?\d{1,4}\p{L}?)?,?\s+([^,;]+)`, 'iu')
const PH_BLK_LOT_A = new RegExp(String.raw`^(?:blk|block|b)\.?[\s-]*(\d{1,4}[a-z]?)\s*,?\s*(?:lot|lt|l)\.?[\s-]*(\d{1,4}[a-z]?)${PH_PHASE},?\s+([^,;]+)`, 'iu')
const PH_BLK_LOT_B = new RegExp(String.raw`^(?:lot|lt|l)\.?[\s-]*(\d{1,4}[a-z]?)\s*,?\s*(?:blk|block|b)\.?[\s-]*(\d{1,4}[a-z]?)${PH_PHASE},?\s+([^,;]+)`, 'iu')
const PH_LOT_ONLY = new RegExp(String.raw`^(?:lot|lt)\.?[\s-]*(\d{1,4}[a-z]?)${PH_PHASE},?\s+([^,;]+)`, 'iu')
const PH_TRAILING_BARANGAY = /\s+(?:brgy|bgy|barangay)\.?\s+.+$/iu
const PH_TRAILING_CORNER = /^(.+?)[.,]?\s+(?:cor\.?|corner)(?:\s+.*|$)/iu
const PH_TRAILING_UNIT_OR_FLOOR = /\s+(?:(?:unit|suite|ste|rm|room|bldg|building|flr|floor|stall|kiosk|door|level|tower)\b\.?(?:\s+.*)?|\d{1,2}(?:st|nd|rd|th)\s+(?:flr|floor)\b.*|(?:g|ug|lg|m|\d{1,2})\s?\/\s?f\b.*|\d{1,2}f\b.*)$/iu
const PH_TRAILING_POSTCODE = /(?<=\b(?:st|street|rd|road|ave|av|avenue|blvd|bvd|boulevard|dr|drive|ln|lane|pl|place|ct|court|cir|circle|ter|terr|terrace|pkwy|pky|parkway|hwy|hi-?way|hway|highway|expy|expwy|expressway|ext|extn|extension|edsa|nlex|slex|sctex|tplex|calax)\.?)\s+(?:[1-8]\d{3}|9[0-7]\d{2}|980\d|981[01])$/iu
const PH_ALLOWED_DIGITS = /\b(?:\d{1,3}(?:st|nd|rd|th)|[cr]-?\d{1,2}|(?:road|rd|street|st|avenue|ave|kalye|highway|hwy|route)\s+\d{1,3})\b/giu

function stripPhLeadingPrefix(text: string): string {
  let out = text
  for (let i = 0; i < 3; i++) {
    const next = out.replace(PH_LEADING_PREFIX, '')
    if (next === out)
      break
    out = next
  }
  return out
}

/**
 * Strip a trailing cross-street clause (`406 Rizal Ave. corner Carriedo st.` -> `Rizal Ave.`)
 * when the leading text already names a street, so numbered intersection business addresses
 * land on their primary street instead of creating splinter corner streets (#406).
 */
function stripPhCrossStreet(text: string): string {
  const match = PH_TRAILING_CORNER.exec(text)
  if (!match)
    return text
  const before = match[1]!.trim()
  if (!before)
    return text
  let expanded = before
  for (const [short, long] of RULES.PH!.writtenOut)
    expanded = typeof long === 'string' ? expanded.replace(short, long) : expanded.replace(short, long)
  return namesStreet('PH', expanded.trim()) ? before : text
}

function cleanPhStreet(raw: string): string | undefined {
  const trimmed = stripPhCrossStreet(
    raw
      .replace(PH_TRAILING_BARANGAY, '')
      .replace(PH_TRAILING_UNIT_OR_FLOOR, '')
      .replace(PH_TRAILING_POSTCODE, '')
      .trim(),
  )
  if (!trimmed || !/\p{L}/u.test(trimmed))
    return undefined
  // Reject stray numbers inside the street segment (phone numbers, uncomma'd postcodes on non-streets, extra numbers).
  if (/\d/.test(trimmed.replace(PH_ALLOWED_DIGITS, '')))
    return undefined
  return trimmed
}
/** The postcode and town some write before the street: `7838 Vajszló, Jókai u. 11.`. */
const TOWN_BEFORE = /^\d{4,6}\s+[^,\d]+,\s*/u
const QUOTES = /["„“”«»]/g
/** A month before a year is a date, and the year no house: `Bulevardul 1 Decembrie 1918`. */
const DATED = /\p{L}(?:mbrie|arie|rtie|prilie|unie|ulie|ugust|ptembrie|ctombrie)$/iu

export interface BusinessLine { street: string, number: string }
/** A type and no name, `Strada .` and `Utca utca` too. */
const TYPE_ALONE = /^(plan|улица|булевард|площад|ulitsa|bulevard|ploshtad|triq|sqaq|pjazza|vjal|λεωφόρος|strada|bulevardul|calea|șoseaua|piața|aleea|utca|út|street|str|road)(?:\s+\1)?[\s.]*$/iu

interface ReadLine extends BusinessLine { line: string, town: string, key: string }

/**
 * The street and house number of an address line, or null when it does not plainly give one of
 * each. Many write a building, a district or the town first (`Bisztró, Fő utca 3`, `кв. Тополи, ул.
 * Липа 2`): what follows is read when it says it is a street. What came before is dropped.
 */
export function readBusinessLine(country: string, line: string, town?: string): BusinessLine | null {
  const found = readParts(country, line, town)
  return found && country === 'HU' && town ? { ...found, street: withoutTownBefore(found.street, town) } : found
}

/** A number before the street of a line that has the house's behind it, Budapest's district or the house's again, but no day: `11 Október 23. utca`. */
const NUMBER_AGAIN = /^\d{1,3}\.? (?!(?:január|február|március|április|május|június|július|augusztus|szeptember|október|november|december)(?!\p{L}))(?=\S+ \S)/iu

/** The street without the town or number that many Hungarian businesses write before it: `Budapest Gádor utca`, `16 Arany János utca` (#477). `Budapest út` is a street. */
function withoutTownBefore(street: string, town: string): string {
  const key = townKey('HU', town)
  const first = /^(\S+) (?=\S+ \S)/u.exec(street)
  const bare = first && townKey('HU', first[1]!) === key ? street.slice(first[0].length) : street
  return bare.replace(NUMBER_AGAIN, '')
}

function readParts(country: string, line: string, town?: string): BusinessLine | null {
  const rules = RULES[country]
  if (!rules)
    return null
  const cleaned = readBack(line).normalize('NFC').replace(/(?:\\n|\n)+/g, ', ').replace(QUOTES, ' ').replace(rules.townAfter ? /\([^)]*\)/g : /$^/, ' ').replace(country === 'CY' ? /['΄´’‘]/g : /$^/, '').replace(/\s+/g, ' ').replace(/[\s,]+$/, '').trim()
  const text = rules.numberFirst ? cleaned : cleaned.replace(TOWN_BEFORE, '')
  const whole = (rules.townAfter && town && readLine(country, withoutTown(country, text, town))) || readLine(country, text)
  if (whole)
    return whole
  const rests = [...text.matchAll(country === 'BG' ? /[,;]\s?|\s(?=(?:ул|бул|ul|bul)\.)/giu : /[,;]\s?/g)].map(match => text.slice(match.index + match[0].length).trim())
  // `9 Amphitrites Street, Protara 5296`: the number before the street, and more after it.
  if (rules.townAfter)
    rests.push(text.split(/[,;]/)[0]!)
  for (const rest of rests) {
    const found = readLine(country, rest)
    if (found && namesStreet(country, found.street))
      return found
  }
  return null
}

/** The line without the town at its end, in any of its spellings: `Democratias 21 Ayia Napa`. */
function withoutTown(country: string, text: string, town: string): string {
  const key = townKey(country, town)
  // Malta's postcode letters behind the town, or in its place: `Triq il-Qadi Żejtun ZTN` (#375).
  if (country === 'MT')
    text = text.replace(/(?<=\p{L}{3}.*)(?:[\s,]+(?:MT|Malta))?[\s,]+(?!MLA\b)[A-Z]{3}(?:\s?\d{4})?$/u, '')
  const starts = [...text.matchAll(/(?<=[\s,])[^\s,]+/g)].slice(-4).map(match => match.index)
  const at = starts.find(start => townKey(country, text.slice(start)) === key)
  return at === undefined ? text : text.slice(0, at).replace(/[\s,]+$/, '')
}

function readLine(country: string, text: string): BusinessLine | null {
  const rules = RULES[country]!
  let number: string | undefined
  let street: string | undefined
  let formattedNumber: string | undefined
  if (rules.numberFirst) {
    if (country === 'PH') {
      const phText = stripPhLeadingPrefix(text)
      const blkFirst = PH_BLK_LOT_A.exec(phText)
      const lotFirst = blkFirst ? null : PH_BLK_LOT_B.exec(phText)
      const lotOnly = blkFirst || lotFirst ? null : PH_LOT_ONLY.exec(phText)
      if (blkFirst) {
        formattedNumber = `Blk ${blkFirst[1]!.toUpperCase()} Lot ${blkFirst[2]!.toUpperCase()}`
        number = formattedNumber
        street = cleanPhStreet(blkFirst[3]!)
      }
      else if (lotFirst) {
        formattedNumber = `Blk ${lotFirst[2]!.toUpperCase()} Lot ${lotFirst[1]!.toUpperCase()}`
        number = formattedNumber
        street = cleanPhStreet(lotFirst[3]!)
      }
      else if (lotOnly) {
        formattedNumber = `Lot ${lotOnly[1]!.toUpperCase()}`
        number = formattedNumber
        street = cleanPhStreet(lotOnly[2]!)
      }
      else {
        const matched = PH_NUMBER_FIRST.exec(phText)
        if (matched) {
          number = matched[1]
          street = cleanPhStreet(matched[2]!)
        }
      }
    }
    else {
      [, number, street] = NUMBER_FIRST.exec(text) ?? []
    }
    // Philippine business lines also put the house number at the end (`Bilibid Viejo St 1054`, `Bilibid Viejo St #1054`, `Road 5 3, Project 6`, #406).
    if (!street && country === 'PH') {
      [, street, number] = NUMBER_LAST.exec(text) ?? []
      if (!street)
        [, street, number] = /^([^,;]*?[^\d,;\s])[\s,]+#\s*(\d{1,4}[a-z]?)(?:[,;].*)?$/iu.exec(text) ?? []
      if (!street)
        [, street, number] = /^((?:road|street|avenue|kalye)\s+\d{1,3})\s+#?(\d{1,4}[a-z]?)(?:[,;].*)?$/iu.exec(text) ?? []
      if (street)
        street = stripPhCrossStreet(street)
      if (street && !namesStreet(country, street.replace(/\s+(?:st|ave|blvd|rd|dr|ext)\.?\s*$/iu, m => m))) {
        // Keep trailing-number parses only when the street itself names a street type (avoids `Makati 1226`).
        let expanded = street.trim()
        for (const [short, long] of rules.writtenOut) expanded = typeof long === 'string' ? expanded.replace(short, long) : expanded.replace(short, long)
        if (!namesStreet(country, expanded)) {
          street = undefined
          number = undefined
        }
      }
    }
  }
  else {
    [, street, number] = NUMBER_LAST.exec(text) ?? []
    if (!street)
      [, number, street] = NUMBER_BEFORE.exec(text) ?? []
  }
  if (!street || !number || number.startsWith('0') || (rules.townAfter && Number.parseInt(number) > 999))
    return null
  street = street.replace(/[\s.,№-]*(?:\b(?:nr|no|num[aă]r(?:ul)?)\b\.?)?[\s,№-]*$/iu, end => end.startsWith('.') ? '.' : '').trim()
  if (/^(?:18|19|20)\d\d$/.test(number) && DATED.test(street))
    return null
  for (const [short, long] of rules.writtenOut) street = typeof long === 'string' ? street.replace(short, long) : street.replace(short, long)
  street = street.replace(/\s+/g, ' ').trim()
  // The town twice before the street: `Budapest Budapest József körút` (#430).
  if (country === 'HU')
    street = street.replace(/^(\p{L}+) \1 (?=\S+ \S)/iu, '')
  // Its kind repeated at the start or again behind the name: `Strada Strada Unirii`, `Șoseaua Colentina Street` (#430).
  if (country === 'RO') {
    street = street
      .replace(/^(strada|aleea|calea|bulevardul|șoseaua|piața|splaiul)(?:\s+\1)+(?=\s+\S)/iu, '$1')
      .replace(/^Strada\s+str\.?\s+(?=\S)/iu, 'Strada ')
      .replace(/^Bulevardul\s+(?:bd|bdul|b-dul|bvd|blvd|bulevard|bul)\.?\s+(?=\S)/iu, 'Bulevardul ')
      .replace(/^Șoseaua\s+(?:[sșş]os|soseaua|şoseaua)\.?\s+(?=\S)/iu, 'Șoseaua ')
      .replace(/^((?:strada|aleea|calea|bulevardul|șoseaua|piața|splaiul)\s\S.*?)\s(?:street|strada|str\.?|st\.?)$/iu, '$1')
  }
  if (country === 'BG') {
    street = street.replace(/^(Улица|Булевард|Площад)(?: \1)+/iu, '$1').replace(/^Улица (?=(?:Булевард|Площад) \S)/iu, '')
      // `Ulitsa Pozitano St`, and the type of `улица Кръстю` as a sign has it.
      .replace(/^((?:Улица|Булевард|Площад)\s\S.*?)\s(?:st|str|street|ul|ул|blvd|bul|бул)\.?$/iu, '$1').replace(/^(?:улица|булевард|площад)(?=\s)/u, type => type.charAt(0).toUpperCase() + type.slice(1))
    // A name in Latin letters keeps them, its type too.
    if (!CYRILLIC.test(street.replace(/^\S+/, '')))
      street = bulgarianInLatin(street)
  }
  if (street.replace(/\P{L}/gu, '').length < 3 || TYPE_ALONE.test(street) || rules.never.test(street.toLowerCase()))
    return null
  // Compact floor labels before a mall or building (`2F SM Megamall`, `3F Robinsons`) are floors, not house numbers, unless the name itself says it is a street (`12F Ayala Ave`, #406).
  if (country === 'PH' && !formattedNumber && /^\d{1,2}f$/i.test(number) && !namesStreet(country, street))
    return null
  const profile = profileOf(country)
  const oneCase = street === street.toUpperCase() || street === street.toLowerCase()
  let shown = displayCase(oneCase ? street.toUpperCase() : street, profile.languages, { types: profile.streetTypes, capitals: oneCase })
  if (country === 'PH') {
    shown = shown
      .replace(/(?<!\p{L})(edsa|nlex|slex|sctex|tplex|calax)(?!\p{L})/giu, match => match.toUpperCase())
      .replace(/(?<!\p{L})([cr])(-?\d{1,2})(?!\p{L}|\d)/giu, (_, letter: string, digits: string) => `${letter.toUpperCase()}${digits}`)
  }
  return {
    street: shown,
    number: formattedNumber ?? (country === 'PH' ? number.replace(/[\s-]/g, '') : number.replace(/\s/g, '')).toUpperCase(),
  }
}

/** Whether a name says it is a street; one that does not needs two houses to be taken for one. */
export const namesStreet = (country: string, street: string): boolean => RULES[country]!.street.test(street.toLowerCase())

/** What some write with a town's name: `com. Slobozia`, `Girne Belediyesi`, `Ballylynan ED`. */
const TOWN_WORDS: Readonly<Record<string, RegExp>> = {
  RO: /^(?:(?:com|loc|mun)\.\s*|sat\s+(?!nou|b[aă]tr))/iu,
  BG: /^(?:село|град)\s+|\s+село$/iu,
  CY: /^δήμος\s+|\s+belediyesi$/iu,
  IE: /\s+ED$/u,
}
/** Counties no town is called after; many give theirs for the town. */
const ROMANIAN_COUNTIES: ReadonlySet<string> = new Set(['arges', 'bihor', 'caras severin', 'dambovita', 'dolj', 'gorj', 'harghita', 'ialomita', 'ilfov', 'maramures', 'mehedinti', 'olt', 'prahova', 'teleorman', 'timis', 'vrancea'])

/** The town a business names, without a county, a postcode or a postal district; null for none. */
export function readBusinessTown(country: string, town: string): string | null {
  town = readBack(town)
  // Three Romanian towns are called after a day, and their number is no postcode.
  const day = country === 'RO' && /^\s*(?:\d{6}\s+)?(?:(?:com|sat|loc)\.?\s+)?(1 decembrie|23 august|2 mai)(?!\p{L})/iu.exec(town)?.[1]
  if (day)
    return day.toLowerCase().replace(/\p{L}/u, letter => letter.toUpperCase())
  const text = town.normalize('NFC').replace(QUOTES, ' ').split(/[,;(/]/)[0]!.replace(/^\s*\d[\d\s]*/, '').replace(/^(?:гр|с|gr)\.\s*|^(?:localitatea|comuna|ora[sșş]ul|municipiul)\s+/iu, '').replace(/\s+(?:[IVX]+\.?\s*ker(?:ület|\.)?|town)$|(?<=^Budapest)\s+[IVX]+\.?$/iu, '').replace(/\s+\d+\p{L}?\s*$/u, '').replace(TOWN_WORDS[country] ?? /$^/, '').replace(/\s+/g, ' ').trim()
  if (text.replace(/\P{L}/gu, '').length < 2 || /\d/.test(text) || /^(?:co|county|jud|judet)\b/i.test(text) || (country === 'MT' && /^(?:reġjun\s.*|malta|gozo|għawdex)$/iu.test(text)) || (country === 'RO' && ROMANIAN_COUNTIES.has(foldText(text))))
    return null
  // The one Irish city many businesses give its Irish name only.
  if (country === 'IE' && /^gaillimh$/i.test(text))
    return 'Galway'
  // Only Bucharest has sectors, and many give theirs for the town.
  if (country === 'RO' && /^sector(?:ul)?$/i.test(text))
    return 'București'
  if (country === 'PH') {
    const stripped = text.replace(/^(?:city|municipality) of /i, '').trim()
    const aliased = PH_TOWN_ALIASES[foldText(stripped)]
    if (aliased)
      return aliased
    if (/^(?:ncr|metro manila|national capital region|philippines|ph)$/i.test(stripped))
      return null
    return displayCase(stripped, profileOf(country).languages, { capitals: stripped === stripped.toUpperCase() })
  }
  return displayCase(text, profileOf(country).languages, { capitals: text === text.toUpperCase() })
}

/**
 * The full names of keys with an initial: `kossuth l u` is `kossuth lajos u` when four in five
 * streets of the country that fit are, and at least five businesses say so.
 */
export function namesForInitials(counts: ReadonlyMap<string, number>): Map<string, string> {
  const fits = new Map<string, Map<string, number>>()
  for (const [key, n] of counts) {
    const words = key.split(' ')
    for (const [i, word] of words.entries()) {
      if (word.length < 4 || words.length < 3)
        continue
      const others = [...words.slice(0, i), '*', ...words.slice(i + 1)].join(' ')
      const names = fits.get(others) ?? new Map<string, number>()
      names.set(word, (names.get(word) ?? 0) + n)
      fits.set(others, names)
    }
  }
  const out = new Map<string, string>()
  for (const key of counts.keys()) {
    const words = key.split(' ')
    for (const [i, word] of words.entries()) {
      // The last word is the type (`u`), and one alone with it is no given name.
      if (word.length > 2 || !/^[a-z]+$/.test(word) || words.length < 3 || i === words.length - 1)
        continue
      const names = [...fits.get([...words.slice(0, i), '*', ...words.slice(i + 1)].join(' ')) ?? []].filter(([name]) => name.startsWith(word))
      const all = names.reduce((sum, [, n]) => sum + n, 0)
      const [best] = names.sort((a, b) => b[1] - a[1])
      if (best && best[1] >= 5 && best[1] >= all * 0.8) {
        out.set(key, [...words.slice(0, i), best[0], ...words.slice(i + 1)].join(' '))
        break
      }
    }
  }
  return out
}

/**
 * The spelling to show of one name: the commonest in the country, but one with its accents, or in
 * the country's own alphabet, when at least a quarter as many write it so. Many leave them out, none adds them.
 * Where the alphabet is not the country's, a name in it is shown only when nobody writes it otherwise.
 */
export function usualSpelling(counts: ReadonlyMap<string, number>, country = 'BG'): string {
  const own = WITH_OWN_ALPHABET.includes(country.toUpperCase())
  const all = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const latin = own ? [] : all.filter(([name]) => !OWN_ALPHABET.test(name))
  const names = latin.length ? latin : all
  const full = names.find(([name, n]) => /[^\x20-\x7E]/.test(name) && n * 4 >= names[0]![1])
  return ((own ? names.find(([name]) => OWN_ALPHABET.test(name)) : undefined) ?? full ?? names[0]!)[0]
}

/** The commonest spelling in Latin letters, or null. */
function latinSpelling(counts: ReadonlyMap<string, number>): string | null {
  return [...counts].filter(([name]) => !OWN_ALPHABET.test(name)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null
}

/**
 * The full keys of names without a word for a street, in the countries that put it first: `car
 * asen` is `ulica car asen` when four in five streets of the country with that name are.
 */
export function namesWithType(counts: ReadonlyMap<string, number>, hasType: (key: string) => boolean): Map<string, string> {
  const typed = new Map<string, Array<[string, number]>>()
  for (const [key, n] of counts) {
    if (!hasType(key))
      continue
    const name = key.slice(key.indexOf(' ') + 1)
    typed.set(name, [...typed.get(name) ?? [], [key, n]])
  }
  const out = new Map<string, string>()
  for (const key of counts.keys()) {
    const full = hasType(key) ? [] : typed.get(key) ?? []
    const best = [...full].sort((a, b) => b[1] - a[1])[0]
    if (best && best[1] >= full.reduce((sum, [, n]) => sum + n, 0) * 0.8)
      out.set(key, best[0])
  }
  return out
}

/** The statements that turn read lines and towns into one row per house. */
function housesSql(input: { raw: string, lines: string, towns: string, out: string, version: string }): string {
  const metres = (a: string, b: string): string => `(111320 * sqrt(pow(${a}lat - ${b}lat, 2) + pow((${a}lon - ${b}lon) * cos(radians(${a}lat)), 2)))`
  const ownAlphabet = `(country IN (${WITH_OWN_ALPHABET.map(quoteSql).join(', ')}))`
  const point = 'round(lat * 100000)::BIGINT AS y, round(lon * 100000)::BIGINT AS x'
  return `
CREATE TEMP TABLE l AS SELECT * FROM read_json(${quoteSql(input.lines)}, format = 'newline_delimited', columns = {country: 'VARCHAR', line: 'VARCHAR', town: 'VARCHAR', street: 'VARCHAR', number: 'VARCHAR', street_key: 'VARCHAR', says_street: 'BOOLEAN', street_alt: 'VARCHAR', written: 'VARCHAR'});
CREATE TEMP TABLE t AS SELECT * FROM read_json(${quoteSql(input.towns)}, format = 'newline_delimited', columns = {country: 'VARCHAR', town: 'VARCHAR', name: 'VARCHAR', latin: 'VARCHAR', town_key: 'VARCHAR'});
CREATE TEMP TABLE found AS SELECT r.id, r.country, r.area, r.lat, r.lon, l.street, l.number, l.street_key, l.says_street, l.street_alt, l.written, t.name AS town, t.latin, t.town_key
  FROM read_parquet(${quoteSql(input.raw)}) r JOIN t USING (country, town) LEFT JOIN l USING (country, line, town);
-- Where a geocoder gave up: a point with businesses of many streets, no single one of them the most (misplacedPoisSql).
CREATE TEMP TABLE lost AS
  SELECT y, x FROM (SELECT ${point}, street_key, count(*) AS n FROM found WHERE street_key IS NOT NULL GROUP BY ALL) GROUP BY ALL HAVING count(*) >= ${LOST_POINT_STREETS} AND max(n) * 2 <= sum(n);
CREATE TEMP TABLE lost_areas AS
  SELECT o.country, o.area FROM (
    SELECT f.country, f.area, count(*) AS n FROM (SELECT *, ${point} FROM found) f JOIN lost USING (y, x) WHERE f.area IS NOT NULL GROUP BY ALL HAVING count(*) >= ${LOST_POSTCODE_PLACES}
  ) o JOIN (SELECT country, area, count(*) AS total FROM found WHERE area IS NOT NULL GROUP BY ALL) a USING (country, area) WHERE o.n * 2 >= a.total;
CREATE TEMP TABLE b AS SELECT * EXCLUDE (y, x) FROM (SELECT *, ${point} FROM found) ANTI JOIN lost USING (y, x) ANTI JOIN lost_areas USING (country, area);
-- The town most businesses of a postcode name, and the towns that are another name of it.
CREATE TEMP TABLE sizes AS
  SELECT country, town_key, count(*) AS n, any_value(mid_lat) AS mid_lat, any_value(mid_lon) AS mid_lon, median(${metres('', 'mid_')}) AS spread
  FROM (SELECT *, median(lat) OVER w AS mid_lat, median(lon) OVER w AS mid_lon FROM b WINDOW w AS (PARTITION BY country, town_key)) GROUP BY ALL;
CREATE TEMP TABLE areas AS SELECT country, area, arg_max(town_key, (n, town_key)) AS main FROM (SELECT country, area, town_key, count(*) AS n FROM b WHERE area IS NOT NULL GROUP BY ALL) GROUP BY ALL;
CREATE TEMP TABLE spelled AS
  SELECT country, town_key, arg_max(main, (n, main)) AS main, max(n) AS n, arg_max(shared, (n, main)) AS shared FROM (SELECT b.country, b.town_key, a.main, count(*) AS n, count(DISTINCT area) AS shared FROM b JOIN areas a USING (country, area) GROUP BY ALL) GROUP BY ALL;
CREATE TEMP TABLE same_town AS
  SELECT s.country, s.town_key, CASE WHEN s.main <> s.town_key AND s.n * 2 > own.n AND big.n > own.n AND (
      (s.shared >= ${OTHER_NAME.postcodes} AND own.spread >= big.spread * ${OTHER_NAME.spread} AND ${metres('own.mid_', 'big.mid_')} <= big.spread)
      OR (big.n >= own.n * ${MISSPELT_TIMES} AND length(own.town_key) > 5 AND damerau_levenshtein(own.town_key, big.town_key) = 1)) THEN s.main ELSE s.town_key END AS main
  FROM spelled s JOIN sizes own USING (country, town_key) JOIN sizes big ON big.country = s.country AND big.town_key = s.main;
CREATE TEMP TABLE town_names AS SELECT country, town_key, coalesce(mode(town ORDER BY town) FILTER (WHERE regexp_matches(town, '[\\p{Cyrillic}\\p{Greek}]') = ${ownAlphabet}), mode(town ORDER BY town)) AS shown, mode(latin ORDER BY latin) AS latin FROM b GROUP BY ALL;
CREATE TEMP TABLE placed AS
  SELECT b.*, coalesce(s.main, b.town_key) AS main, median(b.lat) OVER w AS town_lat, median(b.lon) OVER w AS town_lon
  FROM b LEFT JOIN same_town s USING (country, town_key) WINDOW w AS (PARTITION BY b.country, coalesce(s.main, b.town_key));
CREATE TEMP TABLE near_town AS SELECT * FROM placed WHERE street IS NOT NULL AND ${metres('', 'town_')} <= ${TOWN_KM * 1000};
-- \`Bulevard Aleko Bogoridi\` is Улица Алеко Богориди where the town has no boulevard of that name in its own letters,
-- one street that has it, and the two are in one place. A square is another place than the street of its name (#459).
CREATE TEMP TABLE one_name AS SELECT country, main, street_key, regexp_replace(street_key, '^\\S+ ', '') AS name, bool_or(written IS NULL AND regexp_matches(street, '\\p{Cyrillic}{2}')) AS own, median(lat) AS lat, median(lon) AS lon
  FROM near_town WHERE country = 'BG' AND regexp_matches(street, '^(?i:улица|булевард|ulitsa|bulevard) ') GROUP BY ALL;
CREATE TEMP TABLE retyped AS SELECT l.country, l.main, l.street_key, any_value(o.street_key) AS other FROM one_name l JOIN one_name o USING (country, main, name)
  WHERE NOT l.own AND o.own GROUP BY ALL HAVING count(*) = 1 AND bool_and(${metres('l.', 'o.')} <= ${ONE_NAME_M});
CREATE TEMP TABLE kept AS SELECT n.* REPLACE (coalesce(r.other, n.street_key) AS street_key) FROM near_town n LEFT JOIN retyped r USING (country, main, street_key);
-- A street in one postcode under two towns: the pieces near the one of the postcode's usual town are its own.
CREATE TEMP TABLE pieces AS SELECT country, area, street_key, main, count(*) AS n, median(lat) AS lat, median(lon) AS lon
  FROM kept WHERE area IS NOT NULL AND country IN (${ONE_POST_TOWN.map(quoteSql).join(', ')}) GROUP BY ALL;
CREATE TEMP TABLE one_town AS
  SELECT p.country, p.area, p.street_key, p.main, t.main AS town_main FROM pieces p JOIN (
    SELECT p.* FROM pieces p JOIN areas a USING (country, area) LEFT JOIN same_town s ON s.country = a.country AND s.town_key = a.main
    QUALIFY row_number() OVER (PARTITION BY p.country, p.area, p.street_key ORDER BY p.main = coalesce(s.main, a.main) DESC, p.n DESC, p.main) = 1
  ) t USING (country, area, street_key) WHERE p.main <> t.main AND ${metres('p.', 't.')} <= ${ONE_STREET_M};
CREATE TEMP TABLE settled AS SELECT k.* REPLACE (coalesce(o.town_main, k.main) AS main), k.main AS own FROM kept k LEFT JOIN one_town o USING (country, area, street_key, main);
CREATE TEMP TABLE named AS
  SELECT country, main, street_key, bool_or(says_street) AS says, coalesce(mode(street ORDER BY street) FILTER (WHERE regexp_matches(street, '[\\p{Cyrillic}\\p{Greek}]') = ${ownAlphabet}), mode(street ORDER BY street)) AS street, mode(street_alt ORDER BY street_alt) AS street_alt
  FROM settled GROUP BY ALL HAVING bool_or(says_street) OR count(DISTINCT number) > 1;
CREATE TEMP TABLE streets AS SELECT * FROM named QUALIFY says OR street_key <> main OR count(*) OVER (PARTITION BY country, main) <= ${TOWN_STREETS};
CREATE TEMP TABLE houses AS
  SELECT country, main, street_key, number, area, min(id) AS id, any_value(mid_lat) AS lat, any_value(mid_lon) AS lon, mode(town ORDER BY town) AS town, mode(own ORDER BY own) FILTER (WHERE own <> main) AS other, mode(written ORDER BY written) AS written, count(*) AS n, count(*) FILTER (${metres('', 'mid_')} <= ${TOGETHER_M}) * 2 > count(*) AS together
  FROM (SELECT *, median(lat) OVER w AS mid_lat, median(lon) OVER w AS mid_lon FROM settled WINDOW w AS (PARTITION BY country, main, street_key, number, area)) GROUP BY ALL;
COPY (
  SELECT h.id AS source_id, h.country, n.shown AS locality, CASE WHEN h.other IS NOT NULL THEN o.shown WHEN n.latin <> n.shown THEN n.latin WHEN h.town <> n.shown THEN h.town END AS postal_city, CASE WHEN h.country IN ('SE', 'MT') THEN left(h.area, 3) || ' ' || substr(h.area, 4) ELSE h.area END AS postcode,
    s.street, coalesce(h.written, CASE WHEN s.street_alt <> s.street THEN s.street_alt END) AS street_alt, h.number, round(h.lat, 6)::DOUBLE AS lat, round(h.lon, 6)::DOUBLE AS lon
  FROM houses h JOIN streets s USING (country, main, street_key) JOIN town_names n ON n.country = h.country AND n.town_key = h.main
    -- \`Аджуд\` is Adjud, but no business in it writes both, so nothing says so: such a town is left out (#421).
    AND (n.${ownAlphabet.slice(1, -1)} OR NOT regexp_matches(n.shown, '[\\p{Cyrillic}\\p{Greek}]'))
    LEFT JOIN town_names o ON o.country = h.country AND o.town_key = h.other
  -- A house whose businesses give two postcodes is one house, with the postcode most give. Far apart they are two:
  -- a big town has several streets of one name.
  WHERE h.together AND NOT EXISTS (SELECT 1 FROM houses o WHERE o.together AND o.country = h.country AND o.main = h.main AND o.street_key = h.street_key AND o.number = h.number
    AND (coalesce(o.area, '') <> coalesce(h.area, '')) AND ${metres('h.', 'o.')} <= ${TOGETHER_M} AND (o.area IS NOT NULL, o.n, o.id) > (h.area IS NOT NULL, h.n, h.id))
  ORDER BY h.country, locality, s.street, h.number, h.id
) TO ${quoteSql(input.out)} (FORMAT PARQUET, COMPRESSION ZSTD, KV_METADATA { ${quoteSql(BUSINESS_STREETS_VERSION_KEY)}: ${quoteSql(input.version)} });`
}

export interface PrepareBusinessStreetsOptions {
  /** The Overture release. */
  version: string
  dir: string
  country: string
  /** Read these places instead of the release's. */
  places?: string
  onProgress?: (message: string) => void | Promise<void>
}

/** Writes the houses of one country from one Overture release, once. */
export async function prepareBusinessStreets(options: PrepareBusinessStreetsOptions): Promise<string> {
  const country = options.country.toUpperCase()
  if (!RULES[country])
    throw new Error(`no rules for reading business addresses in ${country}`)
  const file = businessStreetsFile(country)
  const out = join(options.dir, file)
  if (existsSync(out))
    return out
  const places = options.places ?? overturePlacesPath(options.version)
  const workDir = join(options.dir, `.work-${country}-${process.pid}`)
  mkdirSync(workDir, { recursive: true })
  const [raw, lines, towns, part] = ['raw.parquet', 'lines.ndjson', 'towns.ndjson', file].map(file => join(workDir, file)) as [string, string, string, string]
  try {
    await options.onProgress?.('reading business addresses')
    const { postcode } = RULES[country]!
    const area = postcode ? `CASE WHEN regexp_matches(postcode, ${quoteSql(postcode.source)}) THEN postcode END` : 'NULL::VARCHAR'
    await duckdbExec(`COPY (
  SELECT id, country, line, town, ${area} AS area, lat, lon FROM (
    SELECT id, upper(addresses[1].country) AS country, trim(addresses[1].freeform) AS line, trim(addresses[1].locality) AS town, replace(addresses[1].postcode, ' ', '') AS postcode,
      (bbox.ymin + bbox.ymax)::DOUBLE / 2 AS lat, (bbox.xmin + bbox.xmax)::DOUBLE / 2 AS lon
    FROM read_parquet(${quoteSql(places)}, hive_partitioning = 0)
    WHERE ${boundsFilter([country])}
      AND len(list_filter(sources, lambda s: s.dataset ILIKE '%foursquare%')) = 0
      AND NOT ${HELD_OUT}
  ) WHERE country = ${quoteSql(country)} AND town <> ''
) TO ${quoteSql(raw)} (FORMAT parquet, COMPRESSION zstd)`, { s3: places.startsWith('s3://') })

    await options.onProgress?.('reading streets and towns')
    const read = new Map<string, ReadLine[]>()
    const counts = new Map<string, Map<string, number>>()
    const names = new Map<string, Map<string, number>>()
    for await (const row of duckdbRows<{ country: string, line: string, town: string, n: number }>(`SELECT country, line, town, count(*)::INTEGER AS n FROM read_parquet(${quoteSql(raw)}) WHERE line <> '' GROUP BY ALL ORDER BY country, line, town`)) {
      const found = readBusinessLine(row.country, row.line, row.town)
      if (!found)
        continue
      const key = matchKey(row.country, found.street)
      const list = read.get(row.country) ?? []
      list.push({ ...found, line: row.line, town: row.town, key })
      read.set(row.country, list)
      const ofCountry = counts.get(row.country) ?? new Map<string, number>()
      ofCountry.set(key, (ofCountry.get(key) ?? 0) + row.n)
      counts.set(row.country, ofCountry)
      const spelling = names.get(`${row.country} ${key}`) ?? new Map<string, number>()
      spelling.set(found.street, (spelling.get(found.street) ?? 0) + row.n)
      names.set(`${row.country} ${key}`, spelling)
    }
    const lineWriter = freshWriter(lines)
    try {
      for (const [country, list] of read) {
        const ofCountry = counts.get(country)!
        const full = namesForInitials(ofCountry)
        if (RULES[country]!.typeFirst) {
          for (const [key, typed] of namesWithType(ofCountry, key => namesStreet(country, names.get(`${country} ${key}`)!.keys().next().value!)))
            full.set(key, typed)
        }
        // `written` is a house's street in Latin letters, `Bulevard Prague` of `Булевард Прага`: people type that too (#459).
        for (const { line, town, street, number, key } of list) {
          const known = full.get(key)
          const spellings = names.get(`${country} ${known ?? key}`)!
          const spelled = usualSpelling(spellings, country)
          lineWriter.write(`${JSON.stringify({ country, line, town, street: spelled, number, street_key: known ?? key, says_street: namesStreet(country, spelled), street_alt: country === 'BG' ? bulgarianInLatin(spelled) : OWN_ALPHABET.test(spelled) ? latinSpelling(spellings) : null, written: WITH_OWN_ALPHABET.includes(country) && street !== spelled && !OWN_ALPHABET.test(street) ? street : null })}\n`)
        }
      }
    }
    finally {
      await lineWriter.end()
    }
    const townWriter = freshWriter(towns)
    try {
      for await (const row of duckdbRows<{ country: string, town: string }>(`SELECT DISTINCT country, town FROM read_parquet(${quoteSql(raw)}) ORDER BY country, town`)) {
        const name = readBusinessTown(row.country, row.town)
        if (name)
          townWriter.write(`${JSON.stringify({ ...row, name, latin: RULES[row.country]!.otherTownName?.(name) ?? null, town_key: townKey(row.country, name) })}\n`)
      }
    }
    finally {
      await townWriter.end()
    }

    await options.onProgress?.('placing houses')
    await duckdbExec(housesSql({ raw, lines, towns, out: part, version: options.version }))
    renameSync(part, out)
    return out
  }
  finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
