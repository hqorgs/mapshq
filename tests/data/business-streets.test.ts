import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duckdbExec, duckdbRows } from '../../app/Data/duckdb'
import { mappingForSource } from '../../app/Data/sources'
import { bulgarianInLatin, businessStreetSlug, matchKey, namesForInitials, namesStreet, namesWithType, prepareBusinessStreets, readBusinessLine, readBusinessTown, usualSpelling } from '../../app/Data/sources/business-streets'
import { stageCountry } from '../../app/Data/Staging'

// Each build runs several DuckDB processes.
setDefaultTimeout(60_000)

const read = (country: string, line: string): string | null => {
  const found = readBusinessLine(country, line)
  return found && `${found.street} | ${found.number}`
}

describe('reading a business address (#323)', () => {
  it.each([
    ['SE', 'Storgatan 33', 'Storgatan | 33'],
    ['SE', 'KUNGSGATAN 42 b', 'Kungsgatan | 42B'],
    ['SE', '21, Snickarvägen', 'Snickarvägen | 21'],
    ['SE', 'Koppargatan 20 602 23 Norrköping', 'Koppargatan | 20'],
    ['SE', 'Salem centrum, Säbytorgsvägen 4A', 'Säbytorgsvägen | 4A'],
    ['SE', 'c/o Firman, Plan 4', null],
    ['HU', 'Keleti Károly u. 2. II./4', 'Keleti Károly utca | 2'],
    ['HU', 'Budapest, Köztelek u. 6', 'Köztelek utca | 6'],
    ['HU', 'Mikszáth út 17\\n\\n', 'Mikszáth út | 17'],
    ['RO', 'DN1B 1274', null],
    ['RO', 'Strada Piata Craiului 3', 'Piața Craiului | 3'],
    ['RO', 'Piața Victoriei.155 Tronson 6 Etaj 1', null],
    ['RO', 'Strada Luigi Galvani 20 bis', 'Strada Luigi Galvani | 20BIS'],
    ['RO', 'Bloc 27E, Bulevardul Republicii 163', 'Bulevardul Republicii | 163'],
    ['BG', 'гр. Сандански [2800] ул. Македония No 30', 'Улица Македония | 30'],
    ['BG', 'ж.к. Вароша, ул. Никола Симов 23', 'Улица Никола Симов | 23'],
    ['BG', 'Blok 12', null],
    ['BG', 'Улица Г. С. Раковски 48', 'Улица Г. С. Раковски | 48'],
    ['BG', 'Улица 9-ти септември 101', 'Улица 9-ти септември | 101'],
    ['BG', 'с. Тополи 12', null],
    ['BG', 'Lomsko Shose Rd 49', 'Lomsko Shose | 49'],
    ['RO', 'Strada General Nicolae Dăscălescu 490', 'Strada General Nicolae Dăscălescu | 490'],
    ['RO', 'Strada Comuna din Paris 14-16', 'Strada Comuna din Paris | 14'],
    ['IE', '12 A Fergus Drive', 'Fergus Drive | 12A'],
    ['IE', '461 S Circular Rd', 'South Circular Road | 461'],
    ['IE', '3 William St S', 'William Street South | 3'],
    ['IE', '12 black water road', 'Black Water Road | 12'],
    ['SE', 'Herrbeta E4;an', null],
    ['HU', 'Fő u. 15', 'Fő utca | 15'],
    ['HU', '9681 Sótony, Kossuth L.u.56.', 'Kossuth L. utca | 56'],
    ['HU', '7838 Vajszló, Jókai u. 11.', 'Jókai utca | 11'],
    ['HU', 'Csörsz u. 14-16', 'Csörsz utca | 14'],
    ['HU', 'Nagy krt. 3, 2. emelet', 'Nagy körút | 3'],
    ['HU', 'Hrsz 062', null],
    ['HU', '80 Dózsa György Út', 'Dózsa György Út | 80'],
    ['RO', 'Str. Ogorului nr. 171, bl. 2', 'Strada Ogorului | 171'],
    ['RO', 'B-dul Unirii 5', 'Bulevardul Unirii | 5'],
    ['RO', 'Aleea Garofiței numarul 7', 'Aleea Garofiței | 7'],
    ['RO', 'Șoseaua Nicolae Titulescu numărul 12', 'Șoseaua Nicolae Titulescu | 12'],
    ['RO', 'Șoseaua Colentina Street 3', 'Șoseaua Colentina | 3'],
    ['RO', 'Strada Zambilelor Str. 4', 'Strada Zambilelor | 4'],
    ['RO', 'Bulevardul 1 Decembrie 1918 112', 'Bulevardul 1 Decembrie 1918 | 112'],
    ['RO', 'Bulevardul 1 Decembrie 1918', null],
    ['RO', 'DN72 km 9', null],
    ['RO', 'Bloc 7', null],
    // A type and no name, doubled types, and the town twice (#430).
    ['RO', 'Strada . 12', null],
    ['RO', 'Bulevardul . 3', null],
    ['RO', 'Strada Victoriei Strada 11', 'Strada Victoriei | 11'],
    ['RO', 'Strada Strada 5', null],
    ['RO', 'Str. Str. Unirii 5', 'Strada Unirii | 5'],
    ['RO', 'Strada Strada Unirii 5', 'Strada Unirii | 5'],
    ['RO', 'B-dul Bd. Unirii 5', 'Bulevardul Unirii | 5'],
    ['HU', 'Utca utca 4', null],
    ['HU', 'Budapest Budapest József körút 12', 'József körút | 12'],
    ['HU', 'budapest budapest józsef körút 12', 'József Körút | 12'],
    ['HU', 'BUDAPEST BUDAPEST JÓZSEF KÖRÚT 12', 'József Körút | 12'],
    ['HU', 'Budapest Budapest utca 3', 'Budapest Budapest utca | 3'],
    ['BG', 'ул. "Тракия" №9', 'Улица Тракия | 9'],
    ['BG', 'Улица Тодор Александров 30', 'Улица Тодор Александров | 30'],
    ['BG', 'Tsar Boris III St 115', 'Ulitsa Tsar Boris III | 115'],
    ['BG', '37 ул. Битоля', 'Улица Битоля | 37'],
    ['BG', 'ж.к. Младост 4', null],
    // A type written badly, glued on or twice, and shops that are no street (#459).
    ['BG', 'ulitsaIglika 4', 'Ulitsa Iglika | 4'],
    ['BG', 'utilisa Trakia 4', 'Ulitsa Trakia | 4'],
    ['BG', 'улица Кръстю Емандиев 3', 'Улица Кръстю Емандиев | 3'],
    ['BG', 'Улица Булевард Никола Габровски 3', 'Булевард Никола Габровски | 3'],
    ['BG', 'Ulitsa Pozitano St 7', 'Ulitsa Pozitano | 7'],
    ['BG', 'Magazin 3', null],
    ['BG', 'Str. 5', null],
    ['BG', 'Ателие 2', null],
    ['BG', 'g.k. Izgrev 14', null],
    ['BG', 'Zh.K.Trakiya 32', null],
    ['BG', 'Ultisa Georgi Rakovski 7', 'Ulitsa Georgi Rakovski | 7'],
    ['BG', 'Samokovsko Shose Wy 19', 'Samokovsko Shose | 19'],
    ['BG', 'ул. Магазинерска 5', 'Улица Магазинерска | 5'],
    ['BG', '42.0077373, 22.9028913', null],
    ['IE', '40 Dawson St', 'Dawson Street | 40'],
    ['IE', 'Unit 3, 12a Bridge Rd', 'Bridge Road | 12A'],
    ['IE', '61 Camden St Lower', 'Camden Street Lower | 61'],
    ['IE', 'Unit 24 Quayside Shopping Centre', null],
    ['IE', '52 Newtown Business and Enterprise Park', null],
    ['CY', 'Οδός Αγίας Φυλάξεως 66', 'Αγίας Φυλάξεως | 66'],
    ['CY', 'Αρχιεπισκόπου Μακαρίου \'Γ 27', 'Αρχιεπισκόπου Μακαρίου Γ | 27'],
    ['CY', 'Κώστα Μισιαούλη 8-2480', 'Κώστα Μισιαούλη | 8'],
    ['CY', 'Nissi Ave 37', 'Nissi Avenue | 37'],
    ['CY', 'ΟΡΦΕΩΣ 19Γ', 'Ορφεως | 19Γ'],
    ['CY', '39A Perikleous street', 'Perikleous Street | 39A'],
    ['CY', '9 Amphitrites Street, Protara 5296', 'Amphitrites Street | 9'],
    ['CY', 'Ecevit Cd. no.14', 'Ecevit Caddesi | 14'],
    ['CY', 'E902 241', null],
    ['CY', '8541 Καλλέπεια, Κύπρος', null],
    ['CY', 'Georgiou Griva Digeni 20-Shop 11', null],
    ['MT', '96 Triq Il-Kbira', 'Triq il-Kbira | 96'],
    ['MT', '307 Triq Ix - Xatt', 'Triq ix-Xatt | 307'],
    ['MT', '30 Triq Il Palma', 'Triq il-Palma | 30'],
    ['MT', '151 Fortress St', 'Fortress Street | 151'],
    ['MT', '135, St Georges Road', 'St Georges Road | 135'],
    ['MT', '71 triq il-Lunzjata(annunciation street)', 'Triq il-Lunzjata | 71'],
    ['MT', '430 Triq Fleur - De - Lys', 'Triq Fleur-De-Lys | 430'],
    ['MT', '12 VLT 1171', null],
    ['CY', 'Avcılar sokak 27', 'Avcılar Sokak | 27'],
    ['MT', 'Triq il-Qatta', null],
    ['MT', 'Marsa Industrial Estate, A22', null],
  ])('%s: %s', (country, line, expected) => {
    expect(read(country, line)).toBe(expected)
  })

  it('leaves out the town a line ends with, but not the one a street is named after', () => {
    const inTown = (country: string, line: string, town: string): string | undefined => {
      const found = readBusinessLine(country, line, town)
      return found ? `${found.street} | ${found.number}` : undefined
    }
    expect(inTown('CY', 'Democratias 21 Ayia Napa', 'Αγία Νάπα')).toBe('Democratias | 21')
    // The town or its district before a Hungarian street (#477).
    expect(inTown('HU', 'Budapest Gádor utca 12', 'Budapest')).toBe('Gádor utca | 12')
    expect(inTown('HU', '16 Arany János utca 4', 'Budapest')).toBe('Arany János utca | 4')
    expect(inTown('HU', '43 Sopron utca 43.', 'Keszthely')).toBe('Sopron utca | 43')
    expect(inTown('HU', '11 Október utca 4', 'Budapest')).toBe('11 Október utca | 4')
    expect(inTown('HU', 'Szeged Kossuth Lajos sugárút 9', 'Szeged')).toBe('Kossuth Lajos sugárút | 9')
    expect(inTown('HU', 'Budapest út 9', 'Budapest')).toBe('Budapest út | 9')
    expect(inTown('HU', 'Szegedi út 9', 'Szeged')).toBe('Szegedi út | 9')
    expect(inTown('HU', 'Budapest Gádor utca 12', 'Szeged')).toBe('Budapest Gádor utca | 12')
    expect(inTown('MT', '187, High Street Hamrun', 'Ħamrun')).toBe('High Street | 187')
    expect(inTown('MT', '228 Triq is-Santwarju Ħaż-Żabbar', 'Żabbar')).toBe('Triq is-Santwarju | 228')
    expect(inTown('MT', '97 Triq Ħal Tarxien', 'Tarxien')).toBe('Triq Ħal Tarxien | 97')
    expect(inTown('MT', '14 Triq il-Qadi Żejtun ZTN', 'Żejtun')).toBe('Triq il-Qadi | 14')
    expect(inTown('MT', '7 Triq it-Torri Tas-Sliema MT SLM', 'Sliema')).toBe('Triq it-Torri | 7')
    expect(inTown('MT', '21 Triq il-Kanun Santa Venera', 'St Venera')).toBe('Triq il-Kanun | 21')
    expect(inTown('MT', '3 Triq Sir Adrian Dingli', 'Sliema')).toBe('Triq Sir Adrian Dingli | 3')
    expect(inTown('MT', '9 Ix-Xatt Ta\' Xbiex', 'Msida')).toMatch(/Xbiex \| 9$/)
    expect(inTown('MT', '192 Triq Birzebbuga', 'Birżebbuġa')).toBe('Triq Birzebbuga | 192')
    expect(inTown('MT', '5 Triq il-Belt Valletta', 'Żurrieq')).toBe('Triq il-Belt Valletta | 5')
  })

  it.each([
    ['BG', 'Улица Проф. Асен Златаров', 'Ulitsa Professor Asen Zlatarov'],
    ['BG', 'Булевард Д-р Петър Дертлиев', 'Bulevard Doctor Peter Dertliev'],
    ['BG', 'Улица Полк. Кетхудов', 'Ulitsa Polkovnik Kethudov'],
    ['BG', 'Улица Цар Самуил', 'Ulitsa Car Samuil'],
    ['BG', 'Улица Централна', 'Ulitsa Centralna'],
    ['BG', 'Улица Хан Крум', 'Ulitsa Khan Krum'],
    ['BG', 'Улица Отец Паисий', 'Ulitsa Otetz Paisiy'],
    ['BG', 'Улица Одесос', 'Ulitsa Odessos'],
    ['BG', 'Улица Звънче', 'Ulitsa Zvynche'],
    ['BG', 'Булевард 9-ти септември', 'Bulevard 9th September'],
    ['BG', 'Булевард Прага', 'Bulevard Prague'],
    ['BG', 'Улица Св. св. Кирил и Методий', 'Ulitsa Sv. Sveti Kiril I Metodiy'],
    ['BG', 'Улица Свети Свети Кирил и Методий', 'Ulitsa St. Saint Kiril and Methodius'],
    ['BG', 'Улица Отец Паисий', 'Ulitsa Sveti Otets Paisij'],
    ['BG', 'Улица Отец Паисий', 'Ulitsa Otec Paisij'],
    ['BG', 'Булевард Княгиня Мария Луиза', 'Bulevard Knyagina Maria Luisa'],
    ['BG', 'Улица Св. св. Кирил и Методий', 'Ulitsa St. St. Cyril and Methodius'],
    ['BG', 'Улица Свети Климент Охридски', 'Ulitsa Saint Kliment Ohridski'],
    ['BG', 'Улица Уилям Гладстон', 'Ulitsa William Gladstone'],
    ['BG', 'Улица Фредерик Жолио-Кюри', 'Ulitsa Frederic Joliot-Curie'],
    ['BG', 'Булевард Джеймс Баучер', 'Bulevard James Bourchier'],
    ['BG', 'Булевард Братя Бъкстон', 'Bulevard Buxton Brothers'],
    ['BG', 'Улица Фритьоф Нансен', 'Ulitsa Fridtjof Nansen'],
    ['BG', 'Улица Леонардо да Винчи', 'Ulitsa Leonardo Da Vinci'],
    ['CY', 'Λεωφόρος 1ης Απριλίου', '1st April'],
    ['CY', '1ης Απριλίου', 'April 1st'],
    ['CY', '28ης Οκτωβρίου', '28 October Avenue'],
    ['CY', '25ης Μαρτίου', '25th Martiou'],
    ['CY', 'Βασιλέως Κωνσταντίνου', 'Vasileos Constantinou'],
    ['CY', 'Βασίλη Μιχαηλίδη', 'Vasili Michaelidi'],
    ['CY', 'Λεωφόρος Τζον Κέννεντυ', 'John Kennedy'],
    ['CY', 'Λεωφόρος Στροβόλου', 'Strovolos Avenue'],
    ['CY', 'Λήδρας', 'Ledra Street'],
  ])('%s: %s is %s in Latin letters (#459)', (country, own, latin) => {
    expect(matchKey(country, latin)).toBe(matchKey(country, own))
  })

  it.each([
    ['BG', 'Улица 113-та', 'Улица 117-та'],
    ['BG', 'Улица Ст. Планина', 'Улица Св. Планина'],
    ['BG', 'Улица Ст. Караджа', 'Улица Свети Караджа'],
    ['BG', 'Улица Цар Асен', 'Улица Цар Самуил'],
    ['BG', 'Улица Сава Пенев', 'Ulitsa Sava Penchev'],
    ['BG', 'Улица Генерал Гурко', 'Улица Генерал Скобелев'],
    ['CY', '1ης Απριλίου', '1ης Οκτωβρίου'],
    ['CY', 'Σταυρού', 'Stavrovouniou'],
    ['CY', 'Ζήνωνος Κιτιέως', 'Zenonos Pierides'],
  ])('%s: %s is another street than %s', (country, one, other) => {
    expect(matchKey(country, one)).not.toBe(matchKey(country, other))
  })

  it('knows a name that says it is a street', () => {
    expect([['SE', 'Storgatan'], ['HU', 'Fő utca'], ['RO', 'Strada Unirii'], ['BG', 'Булевард Витоша'], ['IE', 'Camden Street Lower'], ['IE', 'Court House Road']].map(([c, s]) => namesStreet(c!, s!))).toEqual([true, true, true, true, true, true])
    expect([['SE', 'Bosjöholm'], ['HU', 'Marispuszta'], ['RO', 'Școala Generală'], ['IE', 'Merrion']].map(([c, s]) => namesStreet(c!, s!))).toEqual([false, false, false, false])
  })

  it('reads the town without its county, postcode or postal district', () => {
    expect([['SE', 'STOCKHOLM'], ['IE', 'Dublin 15'], ['IE', 'Newbridge, Co. Kildare'], ['BG', 'гр. София'], ['HU', '1083 Budapest'], ['RO', '75100'], ['IE', 'Co. Galway'], ['IE', 'Gaillimh'], ['HU', 'Budapest Xviii. Ker.'], ['RO', 'Localitatea Maglavit'], ['RO', 'Sectorul 3'], ['HU', 'Budapest III'], ['MT', 'Luqa (MT)'], ['MT', 'Reġjun tan-Nofsinhar'], ['CY', 'ΛΕΜΕΣΌΣ']].map(([c, t]) => readBusinessTown(c!, t!)))
      .toEqual(['Stockholm', 'Dublin', 'Newbridge', 'София', 'Budapest', null, null, 'Galway', 'Budapest', 'Maglavit', 'București', 'Budapest', 'Luqa', null, 'Λεμεσός'])
  })

  it('reads towns GeoNames did not know as they were written (#323)', () => {
    expect([['RO', '1 Decembrie'], ['RO', 'com. 23 August'], ['RO', '077005 1 DECEMBRIE'], ['RO', 'Com. Slobozia'], ['RO', 'Sat Căldăraru'], ['RO', 'Satu Mare'], ['RO', 'Sat Nou'], ['RO', 'Ilfov'], ['RO', 'Timiș'], ['RO', 'Vaslui'], ['BG', 'Село Костенец'], ['BG', 'Каспичан село'], ['CY', 'Girne Belediyesi'], ['CY', 'Δήμος Ύψωνας'], ['IE', 'Ballylynan ED'], ['SE', 'SollerÃ¶n'], ['SE', 'Järfälla']].map(([c, t]) => readBusinessTown(c!, t!)))
      .toEqual(['1 Decembrie', '23 August', '1 Decembrie', 'Slobozia', 'Căldăraru', 'Satu Mare', 'Sat Nou', null, null, 'Vaslui', 'Костенец', 'Каспичан', 'Girne', 'Ύψωνας', 'Ballylynan', 'Sollerön', 'Järfälla'])
    expect(readBusinessLine('SE', 'VÃ¤sterlÃ¥nggatan 12')).toEqual({ street: 'Västerlånggatan', number: '12' })
    expect(readBusinessLine('RO', 'Str. Pricipala 40')).toEqual({ street: 'Strada Principală', number: '40' })
  })

  it('writes Bulgarian in Latin letters as road signs do', () => {
    expect(['София', 'Улица Щъркел', 'Царица Йоанна', 'Велико Търново'].map(bulgarianInLatin)).toEqual(['Sofia', 'Ulitsa Shtarkel', 'Tsaritsa Yoanna', 'Veliko Tarnovo'])
  })

  it('shows a name with its accents when enough people write them', () => {
    expect(usualSpelling(new Map([['Calea Galati', 60], ['Calea Galați', 40]]))).toBe('Calea Galați')
    expect(usualSpelling(new Map([['Strada Unirii', 60], ['Strada Unirîi', 1]]))).toBe('Strada Unirii')
    expect(usualSpelling(new Map([['Ulitsa Pirin', 9], ['Улица Пирин', 1]]))).toBe('Улица Пирин')
    // Not where the alphabet is another country's (#421).
    expect(usualSpelling(new Map([['Bulevardul Republicii', 9], ['Булевардул Републичий', 8]]), 'RO')).toBe('Bulevardul Republicii')
    expect(usualSpelling(new Map([['Bulevardul Republicii', 9], ['Булевардул Републичий', 8]]), 'ro')).toBe('Bulevardul Republicii')
    expect(usualSpelling(new Map([['Piata Unirii', 9], ['Piața Unirii', 4], ['Пиаца Унирий', 9]]), 'RO')).toBe('Piața Unirii')
    expect(usualSpelling(new Map([['Main Street', 9], ['Μαιν Στριτ', 2]]), 'IE')).toBe('Main Street')
    expect(usualSpelling(new Map([['Атласгатан', 2]]), 'SE')).toBe('Атласгатан')
  })

  it('gives a name without its word for a street the one it has elsewhere', () => {
    const counts = new Map([['ulica car asen', 90], ['bulevard car asen', 5], ['car asen', 7], ['ulica botev', 5], ['bulevard botev', 5], ['botev', 3], ['voda', 1]])
    expect(Object.fromEntries(namesWithType(counts, key => /^(?:ulica|bulevard) /.test(key)))).toEqual({ 'car asen': 'ulica car asen' })
  })

  it('gives an initial the name most streets have, and leaves a doubtful one', () => {
    const counts = new Map([['kossuth lajos u', 900], ['kossuth ferenc u', 20], ['kossuth l u', 40], ['petofi s u', 3], ['petofi sandor u', 500], ['szabo janos u', 9], ['szabo jozsef u', 8], ['szabo j u', 2]])
    expect(Object.fromEntries(namesForInitials(counts))).toEqual({ 'kossuth l u': 'kossuth lajos u', 'petofi s u': 'petofi sandor u' })
  })
})

describe('streets from business addresses (#323)', () => {
  let dir: string
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'mapshq-business-streets-')) })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** country, line, town, postcode, lat, lon, and what is unusual about it */
  type Place = [string, string, string, string | null, number, number, { source?: string, confidence?: number, status?: string }?]
  const [GOT, BUD, SOF, LIM] = [[57.7, 11.97], [47.5, 19.05], [42.697, 23.322], [34.684, 33.038]] as const
  const PLACES: Place[] = [
    ['SE', 'Storgatan 1', 'Göteborg', '411 24', GOT[0], GOT[1]],
    ['SE', 'STORGATAN 1', 'GÖTEBORG', '41124', GOT[0] + 0.0002, GOT[1]],
    ['SE', 'Storgatan 9', 'Gothenburg', '411 24', GOT[0] + 0.001, GOT[1]],
    ...[2, 3, 4, 5].map((n): Place => ['SE', `Vasagatan ${n}`, 'Göteborg', '411 24', GOT[0] + n / 10_000, GOT[1] + 0.002]),
    // Businesses all over the town that use its other name, and a suburb with a postcode of its own.
    // One house with a second postcode, and one with none.
    ['SE', 'Vasagatan 2', 'Göteborg', '411 25', GOT[0] + 0.0002, GOT[1] + 0.002],
    ['SE', 'Vasagatan 2', 'Göteborg', '411 24', GOT[0] + 0.0002, GOT[1] + 0.002],
    ['SE', 'Vasagatan 3', 'Göteborg', null, GOT[0] + 0.0003, GOT[1] + 0.002],
    ...Array.from({ length: 12 }, (_, n): Place => ['SE', `Ringgatan ${n + 1}`, 'Göteborg', `41${100 + n}`, GOT[0] + n / 1000, GOT[1]]),
    ...Array.from({ length: 12 }, (_, n): Place => ['SE', `Ringgatan ${n + 21}`, 'Göteborg', `41${100 + n}`, GOT[0] + n / 1000, GOT[1]]),
    ...Array.from({ length: 12 }, (_, n): Place => ['SE', `Ringgatan ${n + 41}`, 'Gothenburg', `41${100 + n}`, GOT[0] + n / 1000, GOT[1]]),
    ...[61, 62, 63].map((n): Place => ['SE', `Ringgatan ${n}`, 'Götebborg', '411 24', GOT[0], GOT[1]]),
    ...[1, 2, 3, 4].map((n): Place => ['SE', `Hamngatan ${n}`, 'Göteborg', '42671', GOT[0], GOT[1] + n / 1000]),
    ...[5, 6, 7].map((n): Place => ['SE', `Hamngatan ${n}`, 'Hovås', '42671', GOT[0], GOT[1] + n / 1000]),
    // A house in Stockholm that says Göteborg, and a farm with one number.
    ['SE', 'Drottninggatan 5', 'Göteborg', null, 59.33, 18.06],
    ['SE', 'Bosjöholm 506', 'Göteborg', '411 24', GOT[0], GOT[1]],
    // Businesses at one number 5 km apart (one of the three is held out for `bench:recall`).
    ['SE', 'Nygatan 7', 'Göteborg', '411 24', GOT[0], GOT[1]],
    ['SE', 'Nygatan 7', 'Göteborg', '411 24', GOT[0] + 0.045, GOT[1]],
    ['SE', 'Nygatan 7', 'Göteborg', '411 24', GOT[0] + 0.09, GOT[1]],
    // Not to be read: Foursquare's. A doubtful one and a closed one are (#382).
    ['SE', 'Fiskgatan 1', 'Göteborg', '411 24', GOT[0], GOT[1], { source: 'Foursquare' }],
    ['SE', 'Fiskgatan 2', 'Göteborg', '411 24', GOT[0] + 0.011, GOT[1], { confidence: 0.2 }],
    ['SE', 'Fiskgatan 3', 'Göteborg', '411 24', GOT[0] + 0.011, GOT[1], { status: 'permanently_closed' }],
    ...[1, 2, 3, 4, 5].map((n): Place => ['HU', `Kossuth Lajos utca ${n}`, 'Budapest', '1053', BUD[0] + n / 10_000, BUD[1]]),
    ['HU', 'Kossuth L. u. 8', 'Budapest', '1053', BUD[0] + 0.0008, BUD[1]],
    ['BG', 'бул. Витоша 10', 'София', '1000', SOF[0], SOF[1]],
    ['BG', 'Vitosha Blvd 12', 'Sofia', '1000', SOF[0] + 0.0002, SOF[1]],
    ['BG', 'Булевард Витоша 14', 'София', '1000', SOF[0] + 0.0003, SOF[1]],
    ['CY', 'Λεωφόρος Αρχιεπισκόπου Μακαρίου Γ 10', 'Λεμεσός', '3025', LIM[0], LIM[1]],
    ['CY', 'Arch. Makariou III Avenue 12', 'Limassol', '3025', LIM[0] + 0.0002, LIM[1]],
    ['CY', 'Arch. Makarios III Avenue 14', 'Λεμεσός', '3025', LIM[0] + 0.0003, LIM[1]],
    ['MT', '96 Triq Il-Kbira Mosta', 'Mosta', 'MST 4000', 35.909, 14.425],
    ['MT', '98 Triq il Kbira', 'Mosta', 'MST4000', 35.9091, 14.425],
    ['MT', '100 Triq il-Kbira', 'Mosta', 'MST4000', 35.9092, 14.425],
    // A town given as its own street, and a village that has no others.
    ...['Morii', 'Turnului', 'Ocnei', 'Avram Iancu', 'Cetății', 'Tribunei', 'Dealului', 'Lungă', 'Viilor', 'Rusciorului', 'Hipodromului', 'Semaforului', 'Rahovei', 'Livezii', 'Fagului', 'Teilor', 'Zorilor', 'Gării', 'Frigoriferului', 'Oțelarilor', 'Măgheranului', 'Dorobanților'].map((name, n): Place => ['RO', `Strada ${name} 4`, 'Sibiu', '550001', 45.79 + n / 1000, 24.15]),
    // Two that write the town in Cyrillic, as a few do in every Romanian city (#421).
    ['RO', 'Strada Turnului 4', 'Сибиу', '550001', 45.791, 24.151], ['RO', 'Strada Turnului 6', 'Сибиу', '550001', 45.7911, 24.151],
    // A town no business writes in Romanian.
    ['RO', 'Strada Morii 4', 'Аджуд', '625100', 46.1, 27.18],
    ...[3, 5, 7, 9, 11].map((n): Place => ['RO', `Sibiu ${n}`, 'Sibiu', '550001', 45.79 + n / 1000, 24.151]),
    ...[510, 512, 514, 516, 518].map((n): Place => ['RO', `Moisei ${n}`, 'Moisei', '437195', 47.65 + n / 100_000, 24.54]),
    // Businesses of sixteen streets on one point: a geocoder gave up there (#392).
    ...['Aspgatan', 'Björkgatan', 'Cedergatan', 'Drakgatan', 'Ekgatan', 'Furugatan', 'Grangatan', 'Hasselgatan', 'Idegatan', 'Järngatan', 'Klippgatan', 'Lindgatan', 'Månegatan', 'Norrgatan', 'Oxgatan', 'Parkgatan'].map((street, n): Place => ['SE', `${street} ${n + 1}`, 'Göteborg', '411 24', GOT[0] + 0.02, GOT[1] + 0.02]),
    ['BG', 'бул. Прага 5', 'София', '1000', SOF[0], SOF[1] + 0.001], ['BG', 'Prague Blvd 7', 'Sofia', '1000', SOF[0] + 0.0002, SOF[1] + 0.001],
    // One street, written with another type (#459).
    ['BG', 'ул. Алеко Богориди 25', 'София', '1000', SOF[0], SOF[1] - 0.001], ['BG', 'Aleko Bogoridi Blvd 26', 'Sofia', '1000', SOF[0] + 0.0002, SOF[1] - 0.001],
    // One house under both towns keeps the other name, though most give the suburb.
    ...[0, 1].map((): Place => ['SE', 'Strandpromenaden 8', 'Hovås', '42671', GOT[0] + 0.0014, GOT[1]]),
    ['SE', 'Strandpromenaden 8', 'Göteborg', '42671', GOT[0] + 0.0014, GOT[1]],
    // The suburb has most of its postcode, and so the street that half its businesses put in the city.
    ...[1, 2, 3, 4, 5, 6].map((n): Place => ['SE', `Strandpromenaden ${n}`, 'Hovås', '42671', GOT[0] + n / 5000, GOT[1]]),
    // Two villages with one postcode have a street of one name each.
    ...[1, 2, 3, 4].map((n): Place => ['SE', `Byvägen ${n}`, 'Norrby', '79090', 60.6 + n / 5000, 14.5]),
    ...[11, 12, 13, 14].map((n): Place => ['SE', `Byvägen ${n}`, 'Söderby', '79090', 60.57 + n / 5000, 14.5]),
  ]

  it('gives one clean row per house, and stages it as an approximate one', async () => {
    const lit = (v: string | null): string => v === null ? 'NULL::VARCHAR' : `'${v.replaceAll('\'', '\'\'')}'`
    const places = join(dir, 'places.parquet')
    await duckdbExec(`COPY (SELECT * FROM (VALUES ${PLACES.map(([country, line, town, postcode, lat, lon, odd], i) =>
      `(${lit(`ff${String(i).padStart(4, '0')}`)}, [{'country': ${lit(country)}, 'freeform': ${lit(line)}, 'locality': ${lit(town)}, 'postcode': ${lit(postcode)}, 'region': NULL::VARCHAR}], {'xmin': ${lon}::DOUBLE, 'xmax': ${lon}::DOUBLE, 'ymin': ${lat}::DOUBLE, 'ymax': ${lat}::DOUBLE}, ${lit(odd?.status ?? 'open')}, ${odd?.confidence ?? 0.9}::DOUBLE, [{'dataset': ${lit(odd?.source ?? 'meta')}}])`).join(', ')}) t(id, addresses, bbox, operating_status, confidence, sources)) TO '${places}' (FORMAT parquet)`)
    const inputs = await Promise.all(['SE', 'HU', 'BG', 'CY', 'MT', 'RO'].map(country => prepareBusinessStreets({ version: 'r1', dir, country, places })))
    const input = inputs[1]!
    const rows = await Array.fromAsync(duckdbRows<Record<string, any>>(`SELECT country, street, number, locality, postal_city, postcode, street_alt FROM read_parquet([${inputs.map(lit).join(', ')}]) ORDER BY country, street, number`))
    const towns = (street: string): string[] => [...new Set(rows.filter(r => r.street === street).map(r => r.locality))].sort()
    expect(towns('Ringgatan')).toEqual(['Göteborg'])
    expect(rows.some(r => r.postal_city === 'Götebborg')).toBe(true)
    // One street, half of it written with the city: it is the suburb's, and both names find it.
    expect(towns('Hamngatan')).toEqual(['Hovås'])
    expect(new Set(rows.filter(r => r.street === 'Hamngatan').map(r => r.postal_city))).toEqual(new Set(['Göteborg', null]))
    expect(towns('Strandpromenaden')).toEqual(['Hovås'])
    expect(rows.filter(r => r.street === 'Strandpromenaden' && r.number === '8').map(r => r.postal_city)).toEqual(['Göteborg'])
    expect(towns('Byvägen')).toEqual(['Norrby', 'Söderby'])
    const of = (country: string): string[] => rows.filter(r => r.country === country && !['Ringgatan', 'Hamngatan', 'Strandpromenaden', 'Byvägen'].includes(r.street)).map(r => [r.street, r.number, r.locality, r.postcode].join(' | '))
    expect(of('SE')).toEqual([
      'Fiskgatan | 2 | Göteborg | 411 24', 'Fiskgatan | 3 | Göteborg | 411 24',
      'Storgatan | 1 | Göteborg | 411 24', 'Storgatan | 9 | Göteborg | 411 24',
      'Vasagatan | 2 | Göteborg | 411 24', 'Vasagatan | 3 | Göteborg | 411 24', 'Vasagatan | 4 | Göteborg | 411 24', 'Vasagatan | 5 | Göteborg | 411 24',
    ])
    expect(rows.find(r => r.street === 'Storgatan' && r.number === '9')!.postal_city).toBe('Gothenburg')
    expect(of('HU')).toEqual(['1', '2', '3', '4', '5', '8'].map(n => `Kossuth Lajos utca | ${n} | Budapest | 1053`))
    expect(of('BG')).toEqual([...['10', '12', '14'].map(n => `Булевард Витоша | ${n} | София | 1000`), ...['5', '7'].map(n => `Булевард Прага | ${n} | София | 1000`), ...['25', '26'].map(n => `Улица Алеко Богориди | ${n} | София | 1000`)])
    expect(rows.filter(r => r.country === 'BG').every(r => r.postal_city === 'Sofia')).toBe(true)
    expect(rows.filter(r => r.street === 'Булевард Витоша').every(r => r.street_alt === 'Bulevard Vitosha')).toBe(true)
    // `Prague Blvd` is Булевард Прага, and still found by the name the business gave (#459).
    expect(rows.filter(r => r.street === 'Булевард Прага').map(r => [r.number, r.street_alt])).toEqual([['5', 'Bulevard Praga'], ['7', 'Bulevard Prague']])
    expect(new Set(rows.filter(r => r.country === 'CY').map(r => r.locality))).toEqual(new Set(['Λεμεσός']))
    expect(of('MT').every(row => /^Triq il-Kbira \| (?:96|98|100) \| Mosta \| MST 4000$/.test(row))).toBe(true)
    expect(of('MT').length).toBeGreaterThan(1)
    const romanian = new Set(rows.filter(r => r.country === 'RO').map(r => `${r.street}, ${r.locality}`))
    expect(romanian).toContain('Strada Turnului, Sibiu')
    expect([...romanian].filter(name => /\p{Script=Cyrillic}/u.test(name))).toEqual([])
    expect(romanian).toContain('Moisei, Moisei')
    expect(romanian).not.toContain('Sibiu, Sibiu')
    expect(rows.filter(r => r.country === 'CY').map(r => [r.street, r.street_alt, r.locality, r.postal_city].join(' | '))).toContain('Λεωφόρος Αρχιεπισκόπου Μακαρίου Γ | Arch. Makarios III Avenue | Λεμεσός | Limassol')

    const mapping = mappingForSource({ slug: businessStreetSlug('HU'), provider: 'overture' })!
    expect(mapping.name).toBe('business-streets')
    expect(mappingForSource({ slug: 'overture-hr', provider: 'overture' })!.name).toBe('overture-addresses')
    const { report } = await stageCountry({ buildDir: join(dir, 'build'), mapping, country: 'HU', version: 'r1', input })
    expect(report.rowsStaged).toBe(6)
    expect(report.sources).toEqual({ 'overture-business-hu': 6 })
    const staged = await Array.fromAsync(duckdbRows<Record<string, any>>(`SELECT DISTINCT source_slug, placement FROM read_parquet('${join(dir, 'build/stage/country=HU/business-streets.parquet')}')`))
    expect(staged).toEqual([{ source_slug: 'overture-business-hu', placement: 'parcel' }])
  })

  it('comes to an end on an address in letters without case (#382)', () => {
    expect(readBusinessLine('IE', '19 ካምደን ኮርት', 'Cork')).toEqual({ street: 'ካምደን ኮርት', number: '19' })
    expect(() => readBusinessLine('CY', 'ארמניה 35 משרד 101', 'Λευκωσία')).not.toThrow()
  })
})
