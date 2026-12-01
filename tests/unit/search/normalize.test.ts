import { describe, expect, it } from 'bun:test'
import {
  assertNormalizationVersion,
  FOLD_EXPANSION_LIMIT,
  foldText,
  foldWords,
  NORMALIZATION_VERSION,
  NormalizationVersionError,
  TOKEN_SEPARATORS,
} from '../../../app/Search/normalize'

/** The special letters of every launch country, as they appear in real street and place names. */
const COUNTRY_LETTERS: Record<string, Array<[string, string]>> = {
  US: [['Cañon City', 'canon city'], ['Coeur d\'Alene', 'coeur d alene'], ['Martin Luther King Jr. Blvd.', 'martin luther king jr blvd']],
  CA: [['Rue Sainte-Catherine Ouest', 'rue sainte catherine ouest'], ['Trois-Rivières', 'trois rivieres'], ['Chemin de la Côte-des-Neiges', 'chemin de la cote des neiges']],
  MX: [['Av. Insurgentes Sur', 'av insurgentes sur'], ['Ciudad de México', 'ciudad de mexico'], ['Calle Niños Héroes', 'calle ninos heroes']],
  GL: [['Aqqusinersuaq', 'aqqusinersuaq'], ['Nuuk', 'nuuk'], ['Hans Egedesvej', 'hans egedesvej']],
  AT: [['Mariahilfer Straße', 'mariahilfer strasse'], ['Währinger Gürtel', 'wahringer gurtel'], ['Kärntner Ring', 'karntner ring']],
  BE: [['Rue de la Régence', 'rue de la regence'], ['Sint-Pietersnieuwstraat', 'sint pietersnieuwstraat'], ['Liège', 'liege']],
  CH: [['Bahnhofstrasse', 'bahnhofstrasse'], ['Zürich', 'zurich'], ['Rue du Rhône', 'rue du rhone']],
  CZ: [['Václavské náměstí', 'vaclavske namesti'], ['Třída Kpt. Jaroše', 'trida kpt jarose'], ['Žižkov', 'zizkov']],
  DE: [['Hauptstraße', 'hauptstrasse'], ['Königsallee', 'konigsallee'], ['STRASSE DES 17. JUNI', 'strasse des 17 juni']],
  DK: [['Østerbrogade', 'osterbrogade'], ['Æbeløvej', 'aebelovej'], ['Århus', 'arhus']],
  EE: [['Pärnu maantee', 'parnu maantee'], ['Õismäe tee', 'oismae tee'], ['Tõnismägi', 'tonismagi']],
  ES: [['Calle de Alcalá', 'calle de alcala'], ['Plaça de Catalunya', 'placa de catalunya'], ['Avenida de la Peña', 'avenida de la pena']],
  FI: [['Mannerheimintie', 'mannerheimintie'], ['Hämeenkatu', 'hameenkatu'], ['Töölö', 'toolo']],
  FO: [['Tórshavn', 'torshavn'], ['Niels Finsens gøta', 'niels finsens gota'], ['Ðalsvegur', 'dalsvegur']],
  FR: [['Rue de l\'Église', 'rue de l eglise'], ['Boulevard Saint-Germain', 'boulevard saint germain'], ['Place de la Cœur', 'place de la coeur']],
  HR: [['Ulica Đure Đakovića', 'ulica dure dakovica'], ['Trg bana Jelačića', 'trg bana jelacica'], ['Šibenik', 'sibenik']],
  IS: [['Þingholtsstræti', 'thingholtsstraeti'], ['Laugavegur', 'laugavegur'], ['Garðabær', 'gardabaer']],
  IT: [['Via dell\'Università', 'via dell universita'], ['P.zza San Marco', 'p zza san marco'], ['Forlì', 'forli']],
  LI: [['Städtle', 'stadtle'], ['Äulestrasse', 'aulestrasse'], ['Schaan', 'schaan']],
  LT: [['Gedimino prospektas', 'gedimino prospektas'], ['Šv. Ignoto gatvė', 'sv ignoto gatve'], ['Užupio g.', 'uzupio g']],
  LU: [['Rue de l\'Aciérie', 'rue de l acierie'], ['Esch-sur-Alzette', 'esch sur alzette'], ['Kierchbierg', 'kierchbierg']],
  LV: [['Brīvības iela', 'brivibas iela'], ['Krišjāņa Valdemāra iela', 'krisjana valdemara iela'], ['Ķemeri', 'kemeri']],
  NL: [['Kalverstraat', 'kalverstraat'], ['Prinses Irenestraat', 'prinses irenestraat'], ['IJsselmeerdijk', 'ijsselmeerdijk']],
  NO: [['Karl Johans gate', 'karl johans gate'], ['Bjørnstjerne Bjørnsons gate', 'bjornstjerne bjornsons gate'], ['Tromsø', 'tromso']],
  PL: [['ul. Marszałkowska', 'ul marszalkowska'], ['Łódź', 'lodz'], ['Plac Świętokrzyski', 'plac swietokrzyski']],
  PT: [['Rua Augusta', 'rua augusta'], ['Praça do Comércio', 'praca do comercio'], ['Avenida da Liberdade', 'avenida da liberdade']],
  RS: [['Улица Кнеза Михаила', 'ulica kneza mihaila'], ['Булевар краља Александра', 'bulevar kralja aleksandra'], ['Ђорђа Вајферта', 'dorda vajferta']],
  SI: [['Čopova ulica', 'copova ulica'], ['Trg francoske revolucije', 'trg francoske revolucije'], ['Šmartinska cesta', 'smartinska cesta']],
  SK: [['Štúrova', 'sturova'], ['Námestie SNP', 'namestie snp'], ['Ľudovíta Štúra', 'ludovita stura']],
  GB: [['Downing Street', 'downing street'], ['St. Mary\'s Road', 'st mary s road'], ['Bryn-y-Môr', 'bryn y mor']],
  IE: [['Sráid Uí Chonaill', 'sraid ui chonaill'], ['O\'Connell Street', 'o connell street'], ['Baile Átha Cliath', 'baile atha cliath']],
  SE: [['Drottninggatan', 'drottninggatan'], ['Götgatan', 'gotgatan'], ['Malmö', 'malmo']],
  HU: [['Andrássy út', 'andrassy ut'], ['Szőlő utca', 'szolo utca'], ['Győr', 'gyor']],
  RO: [['Strada Lipscani', 'strada lipscani'], ['Calea Victoriei', 'calea victoriei'], ['Bulevardul Ștefan cel Mare', 'bulevardul stefan cel mare']],
  GR: [['Λεωφόρος Βασιλίσσης Σοφίας', 'leoforos vasilissis sofias'], ['Οδός Ερμού', 'odos ermou'], ['Θεσσαλονίκη', 'thessaloniki']],
}

/** Letters decomposition does not reach, each mapped explicitly. */
const EXPLICIT_LETTERS: Array<[string, string]> = [
  ['ß', 'ss'],
  ['ẞ', 'ss'],
  ['ł', 'l'],
  ['Ł', 'l'],
  ['ø', 'o'],
  ['Ø', 'o'],
  ['æ', 'ae'],
  ['Æ', 'ae'],
  ['œ', 'oe'],
  ['đ', 'd'],
  ['Đ', 'd'],
  ['ð', 'd'],
  ['þ', 'th'],
  ['ı', 'i'],
  ['İ', 'i'],
]

/** A deterministic random source so a failing sample can be reproduced. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const ALPHABET = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  ...' \t\n-/\'.,#&()',
  ...'äöüÄÖÜßẞéèêëàâçñõãåøæœłđðþıİčćšžřůýáíóúőűĺľŕťňďėęįūųģķļņāēīōŗş',
  ...'абвгдђежзијклљмнњопрстћуфхцчџшАБВЂЏЉЊЋщъыьэюяєіґ',
  ...'αβγδεζηθικλμνξοπρσςτυφχψωάέήίόύώΑΒΓΔΩ',
  ...'中文العربيةㄱ㎯ﬃ①¼́̈​﻿',
]

function randomString(next: () => number): string {
  const length = Math.floor(next() * 40)
  let s = ''
  for (let i = 0; i < length; i++)
    s += ALPHABET[Math.floor(next() * ALPHABET.length)]
  return s
}

describe('foldText', () => {
  for (const [country, rows] of Object.entries(COUNTRY_LETTERS)) {
    it(`folds ${country} names`, () => {
      for (const [input, expected] of rows)
        expect(foldText(input)).toBe(expected)
    })
  }

  it('maps the letters decomposition leaves alone', () => {
    for (const [input, expected] of EXPLICIT_LETTERS)
      expect(foldText(input)).toBe(expected)
  })

  it('transliterates Serbian Cyrillic to the same text as Serbian Latin', () => {
    const pairs: Array<[string, string]> = [
      ['Њeгошева', 'Njegoševa'],
      ['Љубљанска', 'Ljubljanska'],
      ['Џорџа Вашингтона', 'Džordža Vašingtona'],
      ['Ћирила и Методија', 'Ćirila i Metodija'],
      ['Чубурска', 'Čuburska'],
      ['Јурија Гагарина', 'Jurija Gagarina'],
    ]
    for (const [cyrillic, latin] of pairs)
      expect(foldText(cyrillic)).toBe(foldText(latin))
  })

  it('treats every declared separator as a token boundary', () => {
    for (const sep of TOKEN_SEPARATORS)
      expect(foldText(`haupt${sep}strasse`)).toBe('haupt strasse')
  })

  it('collapses whitespace and trims', () => {
    expect(foldText('  10   Downing\tSt.\n')).toBe('10 downing st')
    expect(foldText('')).toBe('')
    expect(foldText(' - / , ')).toBe('')
  })

  it('agrees with ts-maps normalizePlaceText on Latin text', () => {
    // The ts-maps reference: NFKD, strip marks, lower case, non letters and digits to spaces.
    const reference = (text: string): string => text
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
    for (const sample of ['Saint-Jean-sur-Richelieu', 'Champs-Élysées', 'São Paulo', 'O\'Fallon', 'Ville-Marie, QC', 'Malá Strana', 'Kraków 31-001'])
      expect(foldText(sample)).toBe(reference(sample))
  })

  it('splits into words', () => {
    expect(foldWords('Rue de l\'Église')).toEqual(['rue', 'de', 'l', 'eglise'])
    expect(foldWords('  ')).toEqual([])
  })
})

describe('foldText properties', () => {
  const next = rng(31)
  const samples = Array.from({ length: 20_000 }, () => randomString(next))

  it('is idempotent', () => {
    for (const s of samples) {
      const once = foldText(s)
      expect(foldText(once)).toBe(once)
    }
  })

  it('outputs only ASCII lower case, digits and single inner spaces', () => {
    for (const s of samples)
      expect(foldText(s)).toMatch(/^(?:[a-z0-9]+(?: [a-z0-9]+)*)?$/)
  })

  it('never lengthens beyond the declared bound', () => {
    for (const s of samples)
      expect(foldText(s).length).toBeLessThanOrEqual(s.length * FOLD_EXPANSION_LIMIT)
  })

  it('holds the bound for every single code point', () => {
    for (let cp = 0; cp < 0x110000; cp++) {
      if (cp >= 0xD800 && cp <= 0xDFFF)
        continue
      const s = String.fromCodePoint(cp)
      const folded = foldText(s)
      if (folded.length > s.length * FOLD_EXPANSION_LIMIT)
        throw new Error(`U+${cp.toString(16)} folds to ${folded.length} characters`)
    }
  })

  it('is deterministic across calls', () => {
    for (const s of samples.slice(0, 1000))
      expect(foldText(s)).toBe(foldText(s))
  })
})

describe('normalization version', () => {
  it('is a positive integer', () => {
    expect(Number.isInteger(NORMALIZATION_VERSION)).toBe(true)
    expect(NORMALIZATION_VERSION).toBeGreaterThan(0)
  })

  it('accepts a release folded by this version', () => {
    expect(() => assertNormalizationVersion(NORMALIZATION_VERSION)).not.toThrow()
  })

  it('rejects a release folded by any other version', () => {
    for (const version of [NORMALIZATION_VERSION + 1, NORMALIZATION_VERSION - 1, String(NORMALIZATION_VERSION), undefined, null])
      expect(() => assertNormalizationVersion(version, 'manifest.json')).toThrow(NormalizationVersionError)
  })
})
