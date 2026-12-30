/**
 * Words inside a street's name that a register shortens and people there write
 * in full (#472): `Calle Fco Ferrer` is Calle Francisco Ferrer, `Calle 3 Nte`
 * Calle 3 Norte and `Via Mons Ghidoni` Via Monsignor Ghidoni.
 *
 * Only what is shown changes: search reads both forms (`shortWords.ts`), and
 * names and ids stay as they are. A word that can mean two things stays: `St`
 * is Sant or Santa in Catalan, `Fra` a friar or Frontera, `Cap` a cape. So do
 * the words that street signs shorten too, as Poland's `ks.` and Germany's `Dr.`.
 */

import { CATALAN_AREAS, GALICIAN_AREAS } from './StreetAccents'

/** A pattern, and the word in full; `$1` and on are its groups. */
type InFull = readonly [RegExp, string]

/** `short` as a word of its own, before another word or a number. */
const before = (short: string, full: string, next = '[\\p{L}\\d]'): InFull =>
  [new RegExp(`(?<![\\p{L}\\p{M}\\d'’.])(?:${short})(?:\\. ?| )(?=${next})`, 'giu'), `${full} `]
/** The same, or as the last word of a name: `Calle Alfonso Hdez.`. */
const anywhere = (short: string, full: string): InFull =>
  [new RegExp(`(?<![\\p{L}\\p{M}\\d'’.-])(?:${short})(?![\\p{L}\\p{M}\\d'’/-])\\.?(?=(\\p{L}?))`, 'giu'), full]

/** Families and first names, the same in Spain and in Mexico. */
const SPANISH: readonly InFull[] = [
  // Galicia's parishes: `Lugar Igrexa - Toiriz Sta.ma`, `Lugar Ribela - Cospeito S.ma`. A name cut off behind the word (`Asma Sta.eu`) stays.
  [/(?<![\p{L}\p{M}\d'’.])(?:sta\.? ?|st?\.)ma(?![\p{L}\p{M}])\.?/giu, 'Santa María'],
  before('sta', 'Santa', '\\p{L}{3}'),
  before('sto', 'Santo', '\\p{L}{3}'),
  before('fco', 'Francisco', '\\p{L}'),
  before('gral', 'General', '\\p{L}'),
  before('dr', 'Doctor', '\\p{L}'),
  before('dra', 'Doctora', '\\p{L}'),
  before('mtro', 'Maestro', '\\p{L}'),
  before('tte', 'Teniente', '\\p{L}'),
  before('hnos', 'Hermanos', '\\p{L}'),
  anywhere('fdez', 'Fernández'),
  anywhere('glez', 'González'),
  anywhere('hdez', 'Hernández'),
  anywhere('mtnez|mtez|mnez', 'Martínez'),
  anywhere('rguez|rdguez', 'Rodríguez'),
  anywhere('dguez', 'Domínguez'),
]

/** Not where Catalan or Galician is spoken: the same letters are Nostra Senyora and Nosa Señora there. */
const SPANISH_ONLY: readonly InFull[] = [
  before('ntra|ntr|nta|n(?=\\.? ?sra(?!\\p{L}))', 'Nuestra', '\\p{L}'),
  anywhere('sra', 'Señora'),
  before('vg', 'Virgen', '\\p{L}{2}'),
  [/(?<![\p{L}\p{M}\d'’.-])pol\.? ?ind(?![\p{L}\p{M}\d])\.?/giu, 'Polígono Industrial'],
]

const SPAIN: readonly InFull[] = [
  ...SPANISH,
  before('num', 'Número', '\\d'),
  // Behind the kind of street: `Carretera Toledo-Alc S Juan` goes to Alcázar.
  [/(?<=^(?:avenida|calle|camino|carrer|paseo|plaza|ronda|rúa|travesía) (?:primer )?(?:teniente )?)alc(?:\. ?| )(?=\p{L}{3})/giu, 'Alcalde '],
  [/(?<=^(?:avenida|calle|carrer|paseo|ronda|rúa|travesía) (?:del )?)gl(?:\. ?| )(?=\p{L}{3})/giu, 'General '],
  before('ctra', 'Carretera', '\\p{L}'),
]

const MONTHS = { ene: 'Enero', feb: 'Febrero', mzo: 'Marzo', abr: 'Abril', may: 'Mayo', jun: 'Junio', jul: 'Julio', ago: 'Agosto', sept: 'Septiembre', sep: 'Septiembre', oct: 'Octubre', nov: 'Noviembre', dic: 'Diciembre' }

/** What an ordinal counts in Mexico, lanes and the first of a month: `2A. Cda. de Jalisco`, `1O. de Mayo`. */
const COUNTED = ['andador', 'av', 'avenida', 'calle', 'callejón', 'cerrada', 'privada', 'sección', ...Object.values(MONTHS)].join('|')

const MEXICO: readonly InFull[] = [
  ...SPANISH,
  ...SPANISH_ONLY.slice(0, 2),
  anywhere('mtz', 'Martínez'),
  anywhere('gtz', 'Gutiérrez'),
  anywhere('nte', 'Norte'),
  anywhere('ote', 'Oriente'),
  // `Pte. Juárez` is a president, and `3 Pte` the third street west.
  [/(?<=\d[A-Z]?\.? |\S )pte\.?$/giu, 'Poniente'],
  before('pdte', 'Presidente', '\\p{L}'),
  before('fpe', 'Felipe', '\\p{L}'),
  before('profra', 'Profesora', '\\p{L}'),
  before('prof', 'Profesor', '\\p{L}'),
  before('edo', 'Estado', '\\p{L}'),
  before('mpio', 'Municipio', '\\p{L}'),
  before('hda', 'Hacienda', '\\p{L}'),
  [/(?<=(?<!\p{L})ex-)hda\.?(?= \p{L})/giu, 'Hacienda'],
  before('fracc', 'Fraccionamiento', '\\p{L}'),
  before('cda', 'Cerrada', '\\p{L}'),
  before('priv', 'Privada', '\\p{L}'),
  [/(?<=(?<!\p{L})jos[eé] )ma(?:\. ?| )(?=\p{L})/giu, 'María '],
  [/(?<![\p{L}\p{M}\d'’.-])ma\. ?(?=\p{L})/giu, 'María '],
  // A woman may have either title: those before a name in -a stay as they are.
  before('lic', 'Licenciado', '(?!\\p{L}*a(?!\\p{L}))\\p{L}'),
  before('ing', 'Ingeniero', '(?!\\p{L}*a(?!\\p{L}))\\p{L}'),
  ...Object.entries(MONTHS)
    .map(([short, full]): InFull => [new RegExp(`(?<=\\d(?:o\\.?|ro\\.?)? de )${short}(?![\\p{L}\\p{M}])\\.?`, 'giu'), full]),
]

/** An ordinal in capitals: `1RA. Privada`, `5TO`. `Calle 13A` of Mérida is a street beside 13, and stays. */
const MEXICAN_ORDINAL = /(?<![\p{L}\d])(\d{1,2})(ERA?|D[AO]|RA|RO|TA|TO|MA|MO|VA|VO|NA|NO)(?![\p{L}\d])/gu
const MEXICAN_ORDINAL_LETTER = new RegExp(`(?<![\\p{L}\\d])(\\d{1,2})([AO])(?=\\.? (?:de )?(?:${COUNTED})(?!\\p{L}))`, 'giu')

/** Titles stand before a name of Italian streets; South Tyrol's `Dr.-Streiter-Gasse` is German. */
const ITALIAN_KIND = /^(?:contrada|corso|frazione|galleria|largo|località|lungomare|parco|piazza|piazzale|piazzetta|salita|strada(?:\.da)?|tratto|traversa|via|viale|vico|vicolo) /iu
const ITALY: readonly InFull[] = [
  before('mons', 'Monsignor', '\\p{L}'),
  before('gen', 'Generale', '\\p{L}'),
  before('dr', 'Dottor', '\\p{L}'),
  before('dott', 'Dottor', '\\p{L}(?!sa(?!\\p{L}))'),
  before('cav', 'Cavaliere', '\\p{L}'),
  before('ten', 'Tenente', '\\p{L}'),
  before('ing', 'Ingegner', '\\p{L}'),
  before('prof', 'Professor', '\\p{L}(?!sa(?!\\p{L}))'),
  before('card', 'Cardinale', '\\p{L}'),
  // `Cap` without a dot is a peak in the Alps.
  [/(?<![\p{L}\p{M}\d'’.-])cap\. ?(?=\p{L})/giu, 'Capitano '],
  ...Object.entries({
    'gen[./]le': 'Generale', 'prov\\.le': 'Provinciale', 'stat\\.le': 'Statale', 'com\\.le': 'Comunale', 'vici?\\.le': 'Vicinale', 'priv\\.ta': 'Privata',
    'card\\.le': 'Cardinale', 'com\\.te': 'Comandante', 'm\\.te': 'Monte', 's\\.ta': 'Santa', 'loc\\.t[aà]\'?': 'Località', 'strada\\.da': 'Strada',
    'd\\.co': 'Domenico', 'd\\.le': 'delle',
    'l\\.da(?= vinci)': 'Leonardo da', 'g\\.da(?= verrazzano)': 'Giovanni da',
  }).map(([short, full]): InFull => [new RegExp(`(?<![\\p{L}\\p{M}\\d'’.-])${short}(?!\\p{L})\\.?`, 'giu'), full]),
]

/** Portugal signs `Rua Dr. Alfredo Dias`, so titles stay. */
const PORTUGAL: readonly InFull[] = [
  before('sta', 'Santa', '\\p{L}'),
  before('sto', 'Santo', '\\p{L}'),
  before('pq', 'Parque', '\\p{L}'),
  before('zn', 'Zona', '\\p{L}'),
  [/(?<=(?<!\p{L})zona )ind(?!\p{L})\.?/giu, 'Industrial'],
]

/** Catalan's l·l with a full stop for its dot: `Plaza Marcel.la`. Asturias writes another letter so (`Portiel.la`). */
const L_GEMINADA = /(?<=\p{L}l)\.(?=l\p{L})/giu

function written(name: string, words: readonly InFull[]): string {
  let full = name
  for (const [short, word] of words)
    full = full.replace(short, (_, ...found: unknown[]) => typeof found[0] === 'string' && found[0] ? `${word} ` : word)
  return full
}

/** `name` with the words of its country written out. The first two digits of its postcode say what is spoken there. */
export function wordsInFull(name: string, country: string, postcode?: string | null): string {
  switch (country) {
    case 'ES': {
      const area = postcode?.slice(0, 2) ?? ''
      const spanish = area !== '' && !CATALAN_AREAS.has(area) && !GALICIAN_AREAS.has(area)
      return written(written(CATALAN_AREAS.has(area) ? name.replace(L_GEMINADA, '·') : name, SPAIN), spanish ? SPANISH_ONLY : [])
    }
    case 'MX':
      return written(name, MEXICO)
        .replace(MEXICAN_ORDINAL, (_, number: string, end: string) => number + end.toLowerCase())
        .replace(MEXICAN_ORDINAL_LETTER, (_, number: string, end: string) => number + end.toLowerCase())
    case 'IT':
      return ITALIAN_KIND.test(name) ? written(name, ITALY) : name
    case 'PT':
      return written(name, PORTUGAL)
    case 'RO':
      return name.replace(/^s\.da\.? (?=\p{L})/iu, 'Strada ')
    default:
      return name
  }
}
