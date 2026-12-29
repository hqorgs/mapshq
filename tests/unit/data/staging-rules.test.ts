import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stageBusinessesSql } from '../../../app/Data/BusinessHouses'
import { outsideRegion, outsideRegionSql } from '../../../app/Data/CountryBounds'
import { LOST_POINT_STREETS, LOST_POSTCODE_PLACES, misplacedPoisSql } from '../../../app/Data/Pois'
import { usualSpelling } from '../../../app/Data/sources/business-streets'

const overtureSql = readFileSync(join(import.meta.dir, '../../../app/Data/sources/overture-addresses.sql'), 'utf8')

describe('Italian region bounds guard (#420)', () => {
  it('flags Italian addresses misplaced near Rome while keeping real regional and island coordinates', () => {
    // Staletti (Calabria) and Lampedusa (Sicilia) scattered near Rome.
    expect(outsideRegion('IT', 'Calabria', 12.48796, 41.66297)).toBe(true)
    expect(outsideRegion('IT', 'CALABRIA', 12.48796, 41.66297)).toBe(true)
    expect(outsideRegion('IT', 'Sicilia', 12.49, 41.89)).toBe(true)
    expect(outsideRegion('IT', 'Trentino-Alto Adige/Südtirol', 12.5, 41.9)).toBe(true)

    // Real regional and island coordinates stay inside their boxes.
    expect(outsideRegion('IT', 'Calabria', 16.5395, 38.7644)).toBe(false)
    expect(outsideRegion('IT', 'Sicilia', 12.6, 35.5)).toBe(false) // Lampedusa
    expect(outsideRegion('IT', 'SICILIA', 11.99, 36.78)).toBe(false) // Pantelleria
    expect(outsideRegion('IT', 'Lazio', 12.48796, 41.66297)).toBe(false)
    expect(outsideRegion('IT', 'Valle d\'Aosta/Vallée d\'Aoste', 7.32, 45.737)).toBe(false)
    expect(outsideRegion('IT', 'Toscana', 11.1, 42.25)).toBe(false) // Giannutri
    expect(outsideRegion('IT', 'Campania', 14.23, 40.55)).toBe(false) // Capri
    expect(outsideRegion('IT', 'Sardegna', 8.3, 39.05)).toBe(false) // Carloforte

    // Countries without regional boxes are never flagged.
    expect(outsideRegion('FR', 'Bretagne', 2.35, 48.85)).toBe(false)
    expect(outsideRegionSql('FR')).toBeUndefined()
  })

  it('generates case-insensitive SQL for Italian region checks', () => {
    const sql = outsideRegionSql('IT', 'm.region', 'm.lon', 'm.lat')
    expect(sql).toBeDefined()
    expect(sql).toContain('starts_with(lower(trim(m.region)), \'calabria\')')
    expect(sql).toContain('starts_with(lower(trim(m.region)), \'valle d\'\'aosta\')')
  })
})

describe('Estonian road-land SQL extraction (#451)', () => {
  it('extracts road names case-insensitively and preserves farm and non-road parcel names', () => {
    const match = /regexp_extract\(trim\(number\), '([^']+)', 1, 'i'\), ''\) END AS ee_road/.exec(overtureSql)
    expect(match).not.toBeNull()
    const roadRe = new RegExp(match![1]!, 'iu')

    const roads: Array<[string, string]> = [
      ['Kase tänav L2', 'Kase tänav'],
      ['Kase Tänav L2a', 'Kase Tänav'],
      ['Narva maantee T100', 'Narva maantee'],
      ['NARVA MAANTEE T100', 'NARVA MAANTEE'],
      ['39 Tartu-Jõgeva-Aravete tee', 'Tartu-Jõgeva-Aravete tee'],
      ['11410 Kiia - Vääna-Viti kergliiklustee L26', 'Kiia - Vääna-Viti kergliiklustee'],
      ['11410 Kiia - Vääna-Viti jalgrattatee L26', 'Kiia - Vääna-Viti jalgrattatee'],
      ['22103 Tartu kõrvalmaantee T2', 'Tartu kõrvalmaantee'],
      ['Viljandi ringtee L1', 'Viljandi ringtee'],
      ['Talli tee', 'Talli tee'],
      ['1590090 Ahaste põik', 'Ahaste põik'],
      ['Raekoja plats T1', 'Raekoja plats'],
      ['Arkna tee J1', 'Arkna tee'],
    ]
    for (const [written, expected] of roads)
      expect(roadRe.exec(written)?.[1]).toBe(expected)

    const farmsAndOther = ['Arutee', 'Tohvri', 'Saare-Peedo', 'Piiri haljasala P1', 'Kooli alajaam', 'Rehe 2', '15a']
    for (const kept of farmsAndOther)
      expect(roadRe.exec(kept)).toBeNull()
  })
})

describe('Pontorson and duplicate street type SQL guards (#430)', () => {
  it('strips village, spaced or tight hyphen, postcode, and town from Pontorson streets', () => {
    const match = /regexp_extract\(trim\(street\), '((?:[^']|'')+)', \['name', 'part'\]\) END AS village/.exec(overtureSql)
    expect(match).not.toBeNull()
    const pattern = match![1]!.replaceAll('\'\'', '\'')
    const re = new RegExp(pattern, 'u')

    expect(re.exec('Le Haut Verdun - Vessey 50170 Pontorson')?.slice(1)).toEqual(['Le Haut Verdun', 'Vessey'])
    expect(re.exec('Rue de la Plaine - Pontorson -50170 Pontorson')?.slice(1)).toEqual(['Rue de la Plaine', 'Pontorson'])
    expect(re.exec('Rue de la Plaine - 50170 Pontorson')?.slice(1)).toEqual(['Rue de la Plaine', undefined])
    expect(re.exec('Rue du Pont-Neuf 50170 Pontorson')?.slice(1)).toEqual(['Rue du Pont-Neuf', undefined])
    expect(overtureSql).toContain('boulevard|résidence|hameau')
    expect(overtureSql).toContain('calçada|alameda|rotunda')
  })
})

describe('Script preference and lost-postcode SQL guards (#421, #392)', () => {
  it('prefers Latin spellings outside BG, CY, and GR and native scripts inside them (#421)', () => {
    expect(usualSpelling(new Map([['Arad', 50], ['Арад', 1]]), 'RO')).toBe('Arad')
    expect(usualSpelling(new Map([['Brasov', 20], ['Brașov', 8], ['Брашов', 2]]), 'ro')).toBe('Brașov')
    expect(usualSpelling(new Map([['Main Street', 10], ['Μαιν Στριτ', 1]]), 'IE')).toBe('Main Street')
    expect(usualSpelling(new Map([['Ulitsa Pirin', 9], ['Улица Пирин', 1]]), 'BG')).toBe('Улица Пирин')
    expect(usualSpelling(new Map([['Ermou', 9], ['Ερμού', 1]]), 'GR')).toBe('Ερμού')
    expect(usualSpelling(new Map([['Атласгатан', 2]]), 'SE')).toBe('Атласгатан')
  })

  it('drops both lost points and lost postcodes in BusinessHouses and Pois SQL (#392)', () => {
    const housesSql = stageBusinessesSql({ places: 'places.parquet', country: 'DE', out: 'out.parquet' })
    expect(housesSql).toContain('addresses[1].postcode')
    expect(housesSql).toContain('lost_postcodes AS')
    expect(housesSql).toContain(`HAVING count(*) >= ${LOST_POINT_STREETS}`)
    expect(housesSql).toContain(`HAVING count(*) >= ${LOST_POSTCODE_PLACES}`)
    expect(housesSql).toContain('ANTI JOIN lost_postcodes USING (postcode)')

    const poisSql = misplacedPoisSql('SELECT * FROM p')
    expect(poisSql).toContain('lost_postcodes AS MATERIALIZED')
    expect(poisSql).toContain(`HAVING count(*) >= ${LOST_POSTCODE_PLACES}`)
  })
})
