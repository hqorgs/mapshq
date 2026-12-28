import { describe, expect, it } from 'bun:test'
import { looseAmericanKey, looseStreetKey } from '../../app/Data/LooseStreets'
import { usStreetMatcher } from '../../app/Data/TigerRanges'

/** Real spellings of businesses beside those of the registers (#408). */
describe('the key businesses and registers are joined by (#408)', () => {
  it.each([
    ['PT', 'Rua de Timor', 'RUA TIMOR'],
    ['PT', 'Av. Dr. Lourenço Peixinho', 'Avenida Doutor Lourenço Peixinho'],
    ['PT', 'R. 1º de Maio', 'Rua 1 de Maio'],
    ['PT', 'Praça D. João III', 'Praça Dom João III'],
    ['PT', 'Av. Visc. de Valmor', 'Avenida Visconde Valmor'],
    ['PT', 'R. Nossa Sra. de Fátima', 'Rua Nossa Senhora de Fátima'],
    ['PT', 'Rua de S.pedro nr', 'Rua São Pedro'],
    ['ES', 'C. Real', 'Calle Real'],
    ['ES', 'C/ Real', 'Calle Real'],
    ['ES', 'Iturribide Kalea', 'Calle Iturribide'],
    ['ES', 'Madariaga Etorbidea', 'Avenida Madariaga'],
    ['ES', 'Av. Andalucía', 'Avenida de Andalucía'],
    ['ES', 'Carr. del Albir', 'Carretera Albir'],
    ['ES', 'C. Isla Sta. Elena', 'CALLE ISLA SANTA ELENA'],
    ['ES', 'Carrer d\'Alfred Perenya', 'Carrer Alfred Perenya'],
    ['MX', 'C. 5 Mayo', 'Calle 5 de Mayo'],
    ['IT', 'V.le Roma', 'Viale Roma'],
    ['IT', 'P.zza Garibaldi', 'Piazza Garibaldi'],
    ['IT', 'Via F.lli Cervi', 'Via Fratelli Cervi'],
    ['IT', 'Via dell\'Industria', 'Via Industria'],
    ['RS', 'Ul. Kneza Miloša', 'Кнеза Милоша'],
    ['IT', 'V. Aurelia', 'Via Aurelia'],
    ['IT', 'Via Carlo Capelli', 'VIA CAPELLI CARLO'],
    ['IT', 'Corso Umberto I', 'Corso Umberto Primo'],
    ['IT', 'Via XX Settembre', 'Via Venti Settembre'],
    ['IT', 'Piazza 11 Settembre', 'Piazza Undici Settembre'],
    ['IT', 'Via Papa Giovanni XXIII', 'Via Papa Giovanni Ventitreesimo'],
    ['RS', 'Ulica Svetog Save', 'Sv. Save'],
    ['RS', 'Kralja Petra I', 'Kralja Petra Prvog'],
    ['RS', 'Улица Братства и јединства', 'Братства јединства'],
    ['RS', 'Mirijevski venac br.', 'Mirijevski venac'],
    ['HR', 'Ul. Stjepana Radića', 'Stjepana Radića'],
    ['GB', 'St Johns Road', 'St John\'s Road'],
    ['GB', 'KING EDWARDS ROAD', 'King Edward\'s Road'],
    ['GB', '35 ST. JAMES STREET', 'St James\'s Street'],
    ['GB', 'Hagley Rd W', 'Hagley Road West'],
    ['GB', 'N Silver St', 'North Silver Street'],
    ['GB', 'Epping Grn', 'Epping Green'],
    ['IE', 'Leeson Street Upper', 'Upper Leeson Street'],
    ['IE', 'S Main St', 'South Main Street'],
    ['GR', 'Βενιζέλου Ελευθερίου', 'ΕΛΕΥΘΕΡΙΟΥ ΒΕΝΙΖΕΛΟΥ'],
    ['GR', 'Leof. El. Venizelou', 'Λεωφόρος Ελευθερίου Βενιζέλου'],
    ['GR', 'Αγίου Γεωργίου', 'ΑΓ. ΓΕΩΡΓΙΟΥ'],
    ['GR', 'Chrisostomou Smirnis', 'Χρυσοστόμου Σμύρνης'],
    ['GR', 'Leof. Irakliou', 'Λεωφόρος Ηρακλείου'],
    ['GR', 'Avenue Ippokratous', 'Ιπποκράτους'],
    ['CY', 'Οδός Ευαγόρα Παπαχριστοφόρου', 'Evagora Papachristoforou'],
    ['CY', 'Arch. Makarios III Avenue', 'Λεωφόρος Αρχιεπισκόπου Μακαρίου Γ'],
    ['CY', 'Grigori Auxentiou', 'Grigori Afxentiou'],
    ['BG', 'Pirin Str.', 'ул. Пирин'],
    ['BG', 'Boulevard Maritsa', 'бул. Марица'],
    ['BG', 'Okolovrasten pat', 'Околовръстен път'],
    ['BG', 'bul. Bulgaria', 'бул. България'],
    ['BG', 'Tsar Ivan Asen II St', 'ул. Цар Иван Асен II'],
    ['BG', 'bul. Andrej Lyapchev', 'бул. Андрей Ляпчев'],
    ['CA', 'W 38th Ave', '38 Avenue W'],
    ['CA', 'NS-6', 'Highway 6'],
    ['CA', 'NB-820', 'Route 820'],
    ['CA', 'boul. Perigny', 'Boulevard de Périgny'],
    ['CA', 'Knowlton Rd', 'Chemin de Knowlton'],
    ['CA', '9th Ave S W', '9 AVENUE SW'],
    ['CA', 'Side Road 10', '10 SIDEROAD'],
    ['CA', 'Boulevard Lasalle', 'LASALLE BLVD'],
    ['CA', 'King St W 3rd', 'KING STREET W'],
    ['CA', 'Eglinton Ave W C12', 'EGLINTON AVENUE W'],
  ])('%s: %s is %s', (country, business, register) => {
    expect(looseStreetKey(country, business)).toBe(looseStreetKey(country, register))
  })

  it.each([
    ['PT', 'Largo de São João', 'Rua de São João'],
    ['PT', 'Rua 1º de Maio', 'Rua 1º de Dezembro'],
    ['ES', 'Calle A', 'Calle D'],
    ['ES', 'C-31', 'Calle 31'],
    ['ES', 'Calle San Juan', 'Calle Santa Juana'],
    ['IT', 'Via Roma', 'Viale Roma'],
    ['IT', 'Via XX Settembre', 'Via IV Novembre'],
    ['DE', 'Am Markt', 'Markt'],
    ['GB', 'Princess Street', 'Princes Street'],
    ['GB', 'North Street', 'South Street'],
    ['GB', '1st Avenue', '2nd Avenue'],
    ['GR', 'Αγίου Γεωργίου', 'Αγίου Δημητρίου'],
    ['CA', '9 Avenue SW', '9 Avenue NW'],
    ['CA', '9 Avenue', '9 Street'],
    ['CA', 'Highway 6', 'Highway 7'],
    ['BG', 'бул. Васил Левски', 'ул. Васил Левски'],
  ])('%s: %s is not %s', (country, one, other) => {
    expect(looseStreetKey(country, one)).not.toBe(looseStreetKey(country, other))
  })

  it.each([
    ['US-301 S', 'S US Highway 301', true],
    ['Highway 95', 'State Hwy 95', true],
    ['Us-60', 'Route 60', true],
    ['PA-8', 'RTE 8', true],
    ['FM1825', 'Farm to Market 1825', true],
    ['Research Dr 5th', 'RESEARCH DR', true],
    ['Bragg St A', 'BRAGG ST', true],
    ['Research Blvd LL2', 'RESEARCH BLVD', true],
    ['Highway 7 S', 'Highway 7 N', false],
    ['County Road 9', 'Highway 9', false],
    ['Avenue A', 'Avenue', false],
    ['E 4th St', 'E 5th St', false],
    ['Main St', 'Main Ave', false],
  ])('US: %s and %s: %p', (one, other, same) => {
    const key = usStreetMatcher()
    expect(looseAmericanKey(key(one)) === looseAmericanKey(key(other))).toBe(same)
  })

  it('has no key for a kind of street alone', () => {
    expect(looseStreetKey('ES', 'Calle')).toBe('')
    expect(looseStreetKey('ES', 'Avenida de la')).toBe('ave de la')
  })
})
