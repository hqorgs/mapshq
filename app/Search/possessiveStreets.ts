/**
 * The two names of a street called after a person in Croatia, Slovenia and
 * Serbia (#402).
 *
 * `Ulica Ivana Tkalčića` (Ivan Tkalčić's) and `Tkalčićeva ulica` are one name
 * in two grammatical forms: the genitive of the whole name, and the possessive
 * of the family name. Registers write either, people say either, mostly the
 * short one. A street named one way is therefore indexed under the other too.
 *
 * Read from the name as written, not folded: `-ića` ends a family name, `-ica`
 * mostly a place's (`Gorica`). Serbia's princes, whose title stays in the short
 * form (`Knez Mihailova`), are in princelyStreets.ts.
 */

import type { CountryProfile } from './CountryProfile'

/** First names in the genitive, from the three registers: what stands before a family name in `-ića` at least three times. */
export const FIRST_NAMES: ReadonlySet<string> = new Set([
  'adama aksentija albe aleksandra alekse aleksija alije alimpija alojza alojzija ambroza anastasa andre andreja andreje andrije ante antona antonija',
  'antuna aranđela arsena arsenija atanasija augusta augustina avgusta avrama aćima baltazara bana baneta bartola bate benedikta blagoja blaža bobana',
  'bogdana bogoljuba bogomira bogosava bojana bore borisa borisava borislava borivoja boška bože božidara brane branimira branislava branka bratislava',
  'braće bude budimira cirila cvetka cvjetka dalibora damira damjana damnjana daneta danijela danila danka darka davida davora davorina dejana desimira',
  'dimitrija dinka dobre dobrice dobrivoja dobrosava dominika dositeja draga dragana drage dragića dragiše dragojla dragoljuba dragomira dragoslava',
  'dragotina dragoša dragutina draže dražena dubravka duje dujma dula duleta dušana duška eduarda edvarda emanuela emila eugena ferda ferde filipa frana',
  'franca franceta frane franje gaje gavrila georgija gligorija gliše gojka gorana gordana gradimira gregorja grge grgura gruje gvozdena hamdije hasana',
  'hrvoja ignjata igora ilije isaila isidora ivana ivanke ivice ivka jagoša jakoba jakova janeza janićija janka jaćima jaše jefte jelenka jeremije jerka',
  'jerolima jevrema jevte joakima joce joksima jordana jose josifa josipa jovana jove jovice joze jože jožefa jožeta juleta julija juraja jure jurija',
  'jurja karla kazimira kažimira konstantina kostadina koste krešimira krste labuda lale lazara laze leopolda ljuba ljube ljubisava ljubivoja ljubiše',
  'ljubomira ljudevita ljupčeta lojzeta lole lovra lovre ludvika luja luke maksa maksima mališe manojla marijana marina marinka marjana marka martina',
  'mate mateje matije matka mehmeda metoda mihaela mihaila mihajla mihe mihovila mijaila mijata mije mike mikija mila miladina milana mile milenka',
  'milentija mileta milete milijana milije milinka milisava milivoja milića miljana miljenka miljka miloja milojka milomira milorada milosava milovana',
  'miloša miluna milutina miodraga miomira mira mirana mire mirka miroljuba miroslava mite mitra mića miće miše miška mladena mojsija mojsila mome momira',
  'momčila moše mustafe nastasa nebojše nedeljka nemanje nenada nika nike nikice nikodija nikolaja nikole ninka nićifora novaka novice obrada obrena',
  'omera ostoje otona paje pante pantelije pauna pave pavla paše paška pere perice petra predraga prvoslava rada rade radenka radeta radisava radivoja',
  'radiše radmila radoja radojice radojka radomira radosava radoslava radovana radoša raje rajka rake ranka ranđela rasima ratka ratomira raše relje',
  'rikarda riste rudija rudolfa save saše sekule selimira sima simeona simeuna simona siniše slaviše slavka slavoljuba slađana slobodana spasoja',
  'spiridona srboljuba sredoja srete sretena srećka srđana staneta stanimira stanislava staniše stanka stanoja stefana stepana stepe stevana steve',
  'stipana stipe stjepana stojadina stojana stoleta strahinje sulejmana svete svetislava svetolika svetomira svetozara tadije tanasija tase teodora',
  'teodosija tihomira tike tiosava todora tomaža tome tomislava toneta toze toše trajka trifuna uroša valentina vasa vase vasilija vatroslava velibora',
  'velimira velje veljka veroljuba vese veselina vice vicka vida videna vidoja vidosava viktora viktorja vinka vita vite vitomira vićentija vjekoslava',
  'vladana vlade vladete vladimira vladislava vlajka vlastimira voje vojina vojislava vojka vuka vukadina vukašina vukomana zdenka zdravka zlatka zorana',
  'zvonimira zvonka ćazima ćira časlava čeda čede čedomilja čedomira đoka đoke đorđa đuke đura đure đurđa šime šimuna žarka željka žige žike žikice',
  'živadina živana žive živka živojina živomira živorada živote',
].flatMap(line => line.split(' ')))

/** Rulers are called by their first name: `Kralja Zvonimira`, `Zvonimirova`. */
const RULERS: ReadonlySet<string> = new Set(['bana', 'cara', 'kneza', 'kralja'])

/** Several people, or a place: `Braće Radića`, `Kod Ilića`. */
const NOT_ONE_PERSON: ReadonlySet<string> = new Set(['braće', 'brdo', 'kod', 'naselje', 'obitelji', 'porodice', 'sela', 'selo', 'sestara', 'zaselak', 'zaseok'])

/** What follows a first name without being a family name: `Svetog Jovana Krstitelja`, `Petra Kralja`. */
const NOT_A_FAMILY: ReadonlySet<string> = new Set(['apostola', 'barjaktara', 'cara', 'evanđelista', 'kneza', 'kralja', 'krstitelja', 'nepomuka', 'pustinjaka', 'radnika', 'ulica', 'učitelja'])

/** Short names that belong to no person: a new street, and those called after trees. */
const NOBODYS: ReadonlySet<string> = new Set([
  'bagremova', 'borova', 'brestova', 'brezova', 'brijestova', 'bukova', 'cerova', 'dudova', 'grabova', 'hrastova', 'jablanova', 'jasenova', 'javorova', 'jelova', 'kestenova', 'lijeskova', 'lipova', 'nova', 'orahova', 'topolova', 'vrbova',
])

/** The type before a full name, with its gender in the short one: `Trg Eugena Kvaternika` is `Kvaternikov trg`. */
const TYPES: Readonly<Record<string, { word: string, masculine?: boolean }>> = {
  'ulica': { word: 'ulica' },
  'ul': { word: 'ulica' },
  'ul.': { word: 'ulica' },
  'cesta': { word: 'cesta' },
  'trg': { word: 'trg', masculine: true },
}

/** After these the possessive is `-ev`, after any other consonant `-ov`. */
const SOFT = /(?:[čćđjšž]|lazar)$/
const FAMILY = /^\p{L}{2,}[^aeiou\P{L}]a$/u
const IN_ICH = /^\p{L}{2,}i[ćč]a$/u
const SHORT = /^(\p{L}{2,}[^aeiou\P{L}])[oe]va$/u

/** `Tkalčića` to `Tkalčićev`, `Kozarca` to `Kozarčev`, `Matoša` to `Matošev`, `Horvata` to `Horvatov`. */
function possessive(genitive: string): string {
  const stem = genitive.slice(0, -1).replace(/c$/, 'č')
  return `${stem}${SOFT.test(stem) ? 'ev' : 'ov'}`
}

/** The other form of a street's name as the register writes it, none when it is not called after a person. */
export function possessiveForms(street: string, profile: CountryProfile): string[] {
  if (!profile.languages.some(language => language === 'hr' || language === 'sl' || language === 'sr'))
    return []
  // Serbia's register writes no type for a street.
  const ulica = profile.languages.includes('sr') ? '' : 'ulica'
  const words = street.toLowerCase().trim().split(/\s+/)
  const type = Object.hasOwn(TYPES, words[0]!) ? TYPES[words[0]!] : undefined

  // `Tkalčićeva`, `Tkalčićeva ulica`, `Ulica Tkalčićeva`
  const own = words.filter(word => !['ulica', 'ul', 'ul.'].includes(word))
  const short = own.length === 1 && !NOBODYS.has(own[0]!) ? SHORT.exec(own[0]!) : null
  if (short)
    return [`${ulica} ${short[1]}a`.trim()]

  const person = type ? words.slice(1) : words
  const family = person.at(-1)!
  const before = person.at(-2)
  if (!before || !FAMILY.test(family) || /[oe]va$/.test(family) || /[čsš]koga$/.test(family) || NOT_A_FAMILY.has(family) || person.some(word => NOT_ONE_PERSON.has(word)))
    return []
  if (!IN_ICH.test(family) && !FIRST_NAMES.has(before) && !(RULERS.has(before) && FIRST_NAMES.has(family)))
    return []
  const form = possessive(family)
  return [type?.masculine ? `${form} ${type.word}` : `${form}a ${type?.word === 'cesta' ? 'cesta' : ulica}`.trim()]
}
