import { describe, expect, it } from 'bun:test'
import { duckdbRows } from '../../app/Data/duckdb'
import { SOURCE_MAPPINGS } from '../../app/Data/sources'
import { classifiedSql } from '../../app/Data/Staging'

const lit = (v: string | null): string => v === null ? 'NULL::VARCHAR' : `'${v.replaceAll('\'', '\'\'')}'`

async function cleaned(country: string, rows: Array<[number: string | null, street: string, locality: string | null]>): Promise<Array<Array<string | null>>> {
  const values = rows.map(([number, street, locality], i) => `(${i}, ${lit(number)}, ${lit(street)}, NULL::VARCHAR, ${lit(locality)}, NULL::VARCHAR, NULL::VARCHAR, -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
  const sql = `SELECT * FROM (VALUES ${values}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`
  const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT * FROM (${classifiedSql(sql, country)}) ORDER BY seq`))
  return out.map(row => [row.number!, row.street!, row.locality!])
}

describe('what American registers write into the wrong column (#307)', () => {
  it('takes the house number from before the street, unless the street is named so', async () => {
    const kept: Array<[string, string]> = [['200', '200 Street NW'], ['500', '500 West St'], ['100', '100 Mile House RD'], ['200', '200 Ave B'], ['12', '12 Oaks Farm Road'], ['4675', '467 Hwy 24'], ['350', '350 N']]
    expect(await cleaned('CA', [['712068', '712068 Range Road 74', 'Wembley'], ...kept.map(([n, s]): [string, string, string] => [n, s, 'X'])]))
      .toEqual([['712068', 'Range Road 74', 'Wembley'], ...kept.map(([n, s]) => [n, s, 'X'])])
    expect(await cleaned('US', [['7390', '7390 MS HWY 584', 'X'], ['12', 'CR 1515*', 'X'], [null, 'Main St', 'X']]))
      .toEqual([['7390', 'MS HWY 584', 'X'], ['12', 'CR 1515', 'X'], [null, 'Main St', 'X']])
    expect((await cleaned('US', [['5', 'North St(GREENWICH)', 'X'], ['5', 'State Highway Highway 86 North', 'X'], ['5', 'US Highway 86', 'X']])).map(row => row[1])).toEqual(['North St', 'State Highway 86 North', 'US Highway 86'])
    expect(await cleaned('FR', [['712', '712 Rue Haute', 'X']])).toEqual([['712', '712 Rue Haute', 'X']])
    // A stray mark behind a name, in any country (#375).
    expect((await cleaned('FR', [['1', 'chemin de fabre a gavet *', 'X'], ['1', 'Cole Ave,', 'X'], ['1', 'Rue du Pourquoi Pas ?', 'X']])).map(row => row[1])).toEqual(['chemin de fabre a gavet', 'Cole Ave', 'Rue du Pourquoi Pas ?'])
  })

  it('takes the kind of unit from before a street of Missouri (#428)', async () => {
    const streets: Array<[string, region: string, string, number?: string]> = [
      ['APT ROLLINS Road', 'MO', 'ROLLINS Road'],
      ['Apt North William Street', 'MO', 'North William Street'],
      ['Apt West Broadway', 'MO', 'West Broadway'],
      ['Apt. West Broadway', 'MO', 'West Broadway'],
      ['STE South MAIN Street', 'MO', 'South MAIN Street'],
      ['Ste Forum Boulevard', 'MO', 'Forum Boulevard'],
      ['Ste. Forum Boulevard', 'MO', 'Forum Boulevard'],
      ['Trlr East BROADWAY', 'MO', 'East BROADWAY'],
      ['Trlr Clark Lane', 'MO', 'Clark Lane'],
      ['Rm Oak Ridge Road', 'MO', 'Oak Ridge Road'],
      ['Lot Timber Creek Lane', 'MO', 'Timber Creek Lane'],
      ['Unit West Ash Street', 'MO', 'West Ash Street'],
      ['BLDG I-70 DRIVE NORTHWEST', 'MO', 'I-70 DRIVE NORTHWEST'],
      ['4206 APT ROLLINS Road', 'MO', 'ROLLINS Road', '4206'],
      ['Ste Genevieve Avenue', 'MO', 'Ste Genevieve Avenue'],
      ['Ste. Genevieve Avenue', 'MO', 'Ste. Genevieve Avenue'],
      ['Unit Road', 'MO', 'Unit Road'],
      ['Unit Street', 'RI', 'Unit Street'],
      ['Block House Road', 'MO', 'Block House Road'],
      ['Aptos Hill Road', 'MO', 'Aptos Hill Road'],
      ['Suite Life Circle', 'VA', 'Suite Life Circle'],
      ['RM 1111', 'TX', 'RM 1111'],
      ['RM SERVICE ROAD', 'TX', 'RM SERVICE ROAD'],
    ]
    const rows = streets.map(([street, region, , num], i) => `(${i}, ${lit(num ?? '5')}, ${lit(street)}, NULL::VARCHAR, 'X', NULL::VARCHAR, ${lit(region)}, -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
    const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street FROM (${classifiedSql(`SELECT * FROM (VALUES ${rows}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US')}) ORDER BY seq`))
    expect(out.map(row => row.street)).toEqual(streets.map(([, , street]) => street))
  })

  it('takes a label from behind the street, and keeps the unit it names (#436)', async () => {
    const read = async (rows: Array<[street: string, region: string, town: string, unit?: string]>): Promise<Array<[string, string | null]>> => {
      const values = rows.map(([street, region, town, unit], i) => `(${i}, '5', ${lit(street)}, NULL::VARCHAR, ${lit(town)}, NULL::VARCHAR, ${lit(region)}, -98.0, 40.0, false, ${lit(unit ?? null)})`).join(', ')
      const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street, unit FROM (${classifiedSql(`SELECT * FROM (VALUES ${values}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US')}) ORDER BY seq`))
      return out.map(row => [row.street!, row.unit!])
    }
    expect(await read([
      ['Camping Loop Road Site B14', 'NY', 'Carlton'], ['SWANNER RD RM 9', 'FL', 'MILTON', 'RM 9'], ['N AIRPORT RD HANGAR DD-5', 'FL', 'MILTON'], ['HIGHWAY 90 LAUNDRY ROOM', 'FL', 'PACE'],
      ['ALEX REED TR ACC 1', 'FL', 'JAY'], ['CALCUTTA DR SP 25', 'CA', 'BAKERSFIELD'], ['11th Avenue Rear', 'IL', 'Rock Island'], ['State Hwy 64 Lot 1', 'MO', 'X'], ['BELL LN OFFICE 1', 'FL', 'PACE'],
      ['ALBANY ROAD WC 3248', 'AR', 'X'], ['Jackson Road Cell Tower', 'TN', 'X'], ['Anton Drive PM', 'IL', 'Aurora'], ['BILTER Road PART', 'IL', 'Aurora'], ['Ferry Road 2M', 'IL', 'Aurora'], ['South Broadway 6M', 'IL', 'Aurora'], ['AQUA DRIVE IUKA', 'MS', 'Iuka'], ['2ND AVE MORTON', 'MS', 'MORTON CITY'],
      ['BERRYHILL RD BLDG CC', 'FL', 'PACE'], ['Pacific St #Bldg G', 'CA', 'Rocklin'], ['Paseo Del Pueblo Norte, Unit 4', 'NM', 'El Prado'], ['Camino Comienzo Bello, Unit A', 'NM', 'El Prado'], ['N Lake Blvd #Office', 'CA', 'Carnelian Bay'],
    ])).toEqual([
      ['Camping Loop Road', 'SITE B14'], ['SWANNER RD', 'RM 9'], ['N AIRPORT RD', 'HANGAR DD-5'], ['HIGHWAY 90', 'LAUNDRY ROOM'],
      ['ALEX REED TR', 'ACC 1'], ['CALCUTTA DR', 'SP 25'], ['11th Avenue', 'REAR'], ['State Hwy 64', 'LOT 1'], ['BELL LN', 'OFFICE 1'],
      ['ALBANY ROAD', null], ['Jackson Road', null], ['Anton Drive', null], ['BILTER Road', null], ['Ferry Road', null], ['South Broadway', null], ['AQUA DRIVE', null], ['2ND AVE', null],
      ['BERRYHILL RD', 'BLDG CC'], ['Pacific St', 'BLDG G'], ['Paseo Del Pueblo Norte', 'UNIT 4'], ['Camino Comienzo Bello', 'UNIT A'], ['N Lake Blvd', 'OFFICE'],
    ])
    const names: Array<[string, string, string]> = [
      ['Lower Landing Road', 'NJ', 'X'], ['Trailer Court', 'WY', 'X'], ['Twin Barns Road', 'IL', 'X'], ['La Vela Circle Lower', 'WI', 'Brookfield'], ['County Road 12 North', 'TX', 'X'], ['Parking Lot A', 'TX', 'X'],
      ['Zoe Post Office', 'KY', 'X'], ['Mill Site 4', 'CO', 'X'], ['Road to Iuka', 'MS', 'Iuka'], ['Old Iuka', 'MS', 'Iuka'], ['Main Street Iuka', 'AL', 'Iuka'], ['Hangar Road', 'FL', 'X'], ['State Street SP 5', 'NY', 'X'],
      ['Tehachapi-Willow Spr Rd Sp Gs', 'CA', 'Tehachapi'], ['Fairfax Street Acc', 'VA', 'Radford'],
    ]
    expect(await read(names)).toEqual(names.map(([street]) => [street, null]))
  })

  it('leaves out a word of the register around the name (#477)', async () => {
    const read = async (rows: Array<[street: string, region: string]>): Promise<string[]> => {
      const values = rows.map(([street, region], i) => `(${i}, NULL::VARCHAR, ${lit(street)}, NULL::VARCHAR, 'X', NULL::VARCHAR, ${lit(region)}, -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
      const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street FROM (${classifiedSql(`SELECT * FROM (VALUES ${values}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US')}) ORDER BY seq`))
      return out.map(row => row.street!)
    }
    expect(await read([['Tyree Mountain WC 14', 'AR'], ['Bottoms Wc 4692', 'AR'], ['WC 14', 'AR'], ['Tyree Mountain WC 14', 'OK']])).toEqual(['Tyree Mountain', 'Bottoms', 'WC 14', 'Tyree Mountain WC 14'])
    expect(await read([['Apt A', 'MO'], ['Ste Artist', 'MO'], ['Lot Dr', 'MO'], ['Ste Genevieve', 'MO'], ['Unit A', 'KS']])).toEqual(['Unnamed Road', 'Unnamed Road', 'Lot Dr', 'Ste Genevieve', 'Unit A'])
    expect(await read([['Vz County Road 3501', 'TX'], ['Rs County Road 1301', 'TX'], ['Null Konklin Rd', 'CA'], ['Null Road 35 1/2', 'CA'], ['NULL AVENUE 14 1/2 NULL', 'CA'], ['12th Lane Fi', 'WA'], ['Canon Rd Cp', 'CA']]))
      .toEqual(['County Road 3501', 'County Road 1301', 'Konklin Rd', 'Road 35 1/2', 'AVENUE 14 1/2', '12th Lane', 'Canon Rd'])
    expect(await read([['Vz Co Rd 1104', 'TX'], ['Vz CR 4811', 'TX'], ['Vz 4811', 'TX'], ['Rs Counrt Road 2370', 'TX'], ['Rs Co Rd1622', 'TX'], ['Vz Co Prv Rd 6138', 'TX'], ['Banks Road Null', 'AR'], ['- 54th Avenue S.E.', 'AB']]))
      .toEqual(['County Road 1104', 'County Road 4811', 'County Road 4811', 'County Road 2370', 'County Road 1622', 'Private Road 6138', 'Banks Road', '54th Avenue S.E.'])
    const kept: Array<[string, string]> = [['Null Road', 'CA'], ['Null Hollow Road', 'KY'], ['Vz Ranch Road', 'TX'], ['Semper Fi', 'WA'], ['Girl Scout Cp', 'CA'], ['Rs County Road 5', 'OK'], ['Rotten Row', 'IL'], ['Bilter Road Part', 'IL']]
    expect(await read(kept)).toEqual(kept.map(([street]) => street))
  })

  it('writes out what a road goes on as (#477)', async () => {
    const read = async (country: string, streets: string[]): Promise<string[]> => {
      const values = streets.map((street, i) => `(${i}, NULL::VARCHAR, ${lit(street)}, NULL::VARCHAR, 'X', NULL::VARCHAR, 'NH', -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
      const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street FROM (${classifiedSql(`SELECT * FROM (VALUES ${values}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, country)}) ORDER BY seq`))
      return out.map(row => row.street!)
    }
    expect(await read('US', ['Franklin St Exd', 'Spring St Exn', 'Love Loop Spr', 'BRAGG ST SPR', 'Cll Seis', 'N Cll Seis', 'Cold Spr', 'Cll', 'Banks Exd', 'Cobble Hill Exn']))
      .toEqual(['Franklin St Extended', 'Spring St Extension', 'Love Loop Spur', 'BRAGG ST SPUR', 'Calle Seis', 'N Calle Seis', 'Cold Spr', 'Cll', 'Banks Extended', 'Cobble Hill Extension'])
    expect(await read('CA', ['Park Street EXTEN', 'PARK ST EXTEN', 'Goldenville EXTEN', 'Franklin St Exd'])).toEqual(['Park Street Extension', 'PARK ST EXTENSION', 'Goldenville Extension', 'Franklin St Exd'])
  })

  it('leaves out the blocks Carrollton in Texas lists among its houses (#430)', async () => {
    const rows = [
      ['Block Luna Road', 'TX', 'Carrollton'],
      ['1200 Block Luna Road', 'TX', 'Carrollton'],
      ['Block Luna Road', 'TX', 'Carrollton, TX'],
      ['Block Luna Road', 'TX', 'CARROLLTON 75006'],
      ['Block Parkview', 'TX', 'Carrollton'],
      ['Luna Road', 'TX', 'Carrollton'],
      ['Block Road', 'TX', 'Carrollton'],
      ['North Block Perry Road', 'TX', 'Carrollton'],
      ['East Block 35E NB', 'TX', 'Carrollton'],
      ['North Block Road', 'TX', 'Carrollton'],
      ['Block Island Road', 'CT', 'Branford'],
      // Without a town, where Carrollton is and elsewhere.
      ['BLOCK WEBB CHAPEL Road', 'TX', 'Not stated', '-96.8714, 32.9473'],
      ['BLOCK WEBB CHAPEL Road', 'TX', null, '-96.8714, 32.9473'],
      ['Block Creek Road', 'TX', 'Not stated', '-98.7, 30.0'],
    ]
      .map(([street, region, town, at], i) => `(${i}, '1200', ${lit(street!)}, NULL::VARCHAR, ${town ? lit(town) : 'NULL'}::VARCHAR, NULL::VARCHAR, ${lit(region!)}, ${at ?? '-98.0, 40.0'}, false, NULL::VARCHAR)`).join(', ')
    const sql = classifiedSql(`SELECT * FROM (VALUES ${rows}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US', SOURCE_MAPPINGS['us-nad']!.namelessStreets!.US)
    const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT street, drop_reason FROM (${sql}) ORDER BY seq`))
    expect(out.map(row => [row.street, row.drop_reason])).toEqual([
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['Luna Road', null],
      ['Block Road', null],
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['North Block Road', null],
      ['Block Island Road', null],
      ['Unnamed Road', 'nameless_street'],
      ['Unnamed Road', 'nameless_street'],
      ['Block Creek Road', null],
    ])
  })

  it('joins a fraction or a letter to its number', async () => {
    expect((await cleaned('US', [['520 -1/2', 'Main St', 'X'], ['13759 -A', 'Main St', 'X'], ['721-781', 'Main St', 'X']])).map(row => row[0])).toEqual(['520 1/2', '13759 A', '721-781'])
  })

  it('takes a word that says there is no town for none (#366)', async () => {
    const none = ['COUNTY', 'RURAL', 'unknown', 'N/A', 'None', 'US', 'UNINC DOUG', 'UNINCORPORTATED', 'Unorganized Territory 2', 'UNORGANIZED TERRITORY 145-28', 'DISTRICT 10', '03', '2', 'NO TOWN', 'PL']
    expect((await cleaned('US', none.map(town => ['5', 'Main St', town]))).map(row => row[2])).toEqual(none.map(() => null))
    const towns = ['Rural Hall', 'Rural Retreat', 'County Line', 'Union', 'Unity', 'Nonesuch', 'Usk', 'Ai', 'Okay', 'Orange County', 'Ninety Six']
    expect((await cleaned('US', towns.map(town => ['5', 'Main St', town]))).map(row => row[2])).toEqual(towns)
    expect((await cleaned('US', [['5', 'Main St', 'Unincorporated Summit County'], ['5', 'Main St', 'Wheatland, Mo'], ['5', 'Main St', 'City and Borough of Juneau'], ['5', 'Main St', 'BRAZOS CO']])).map(row => row[2])).toEqual(['Summit County', 'Wheatland', 'Juneau', 'BRAZOS COUNTY'])
  })

  it('takes the country around a town for the town, and no masked ZIP code for one (#419)', async () => {
    expect((await cleaned('US', [['5', 'Main St', 'Broken Bow Rural'], ['5', 'Main St', '971XX'], ['5', 'Main St', 'Rural Hall']])).map(row => row[2])).toEqual(['Broken Bow', null, 'Rural Hall'])
  })

  it('takes no county for the town of the mail (#366)', async () => {
    const offices = ['DENTON COUNTY', 'Brazos Co', 'Northern Piscataquis CNT', 'Caddo Parish', 'Unincorporated Community', 'Denton', 'Parish', 'Monroe Township', 'County Line', 'Waco']
    const rows = offices.map((office, i) => `(${i}, '5', 'Main St', NULL::VARCHAR, 'Orange County', ${lit(office)}, 'TX', -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
    const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT locality, postal_city FROM (${classifiedSql(`SELECT * FROM (VALUES ${rows}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US')}) ORDER BY seq`))
    expect(out.map(row => row.postal_city)).toEqual([null, null, null, null, null, 'Denton', 'Parish', 'Monroe Township', 'County Line', 'Waco'])
    // The county stays what it is: the municipality, by which the street is still found.
    expect(new Set(out.map(row => row.locality))).toEqual(new Set(['Orange County']))
  })

  it('names no post office building, code, state or census area for a town (#374)', async () => {
    const offices: Array<[string, region: string | null, string | null]> = [
      ['Maricopa Carrier Annex', 'AZ', null], ['Scottsdale Airpark', 'AZ', null], ['Laveen Annex', 'AZ', null], ['ATL', 'GA', null], ['WILM', 'NC', null], ['RGC', 'TX', null], ['Incorporated', 'IN', null], ['<Null>', 'AL', null],
      ['ALEXANDRIA KY', 'KY', 'ALEXANDRIA'], ['FT MITCHELL KY', 'KY', 'FT MITCHELL'], ['Allenton, WI', 'WI', 'Allenton'], ['WHEATLAND. MO', 'MO', 'WHEATLAND'], ['Clifton Me', 'ME', 'Clifton'],
      ['Manchester CDP', 'CT', 'Manchester'], ['VAIL AREA', 'CO', 'VAIL'], ['SANTA BARBARA UNINCORPORATED', 'CA', 'SANTA BARBARA'], ['Point Pleasant Boro', 'NJ', 'Point Pleasant'],
      ['Mclean', 'VA', 'MCLEAN'], ['Mckees Rocks', 'PA', 'MCKEES ROCKS'], ['Mcbh Kaneohe Bay', 'HI', 'Mcbh Kaneohe Bay'], ['OFALLON', 'MO', 'O\'FALLON'], ['Ofallon', 'IL', 'O\'FALLON'],
      ['In', 'IN', null], ['KY', 'KY', null], ['Mo', 'MO', null],
      // Towns of their own, and a county.
      ['COLLEGE STATION', 'TX', 'COLLEGE STATION'], ['Annex', 'OR', 'Annex'], ['Atlanta', 'GA', 'Atlanta'], ['McLean', 'VA', 'McLean'], ['Mc Lean', 'VA', 'Mc Lean'], ['LAKE CO', 'CO', null], ['Mexico', 'MO', 'Mexico'], ['Bangor', null, 'Bangor'],
    ]
    const rows = offices.map(([office, region], i) => `(${i}, '5', 'Main St', NULL::VARCHAR, 'X', ${lit(office)}, ${lit(region)}, -98.0, 40.0, false, NULL::VARCHAR)`).join(', ')
    const out = await Array.fromAsync(duckdbRows<Record<string, string | null>>(`SELECT postal_city FROM (${classifiedSql(`SELECT * FROM (VALUES ${rows}) t(seq, number, street, street_alt, locality, postal_city, region, lon, lat, retired, unit)`, 'US')}) ORDER BY seq`))
    expect(out.map(row => row.postal_city)).toEqual(offices.map(([, , town]) => town))
  })

  it('names no such building, area or number for the municipality either (#366, #374)', async () => {
    const towns: Array<[string, string | null]> = [
      ['Laveen Annex', null], ['Cave Creek Carrier Annex', null], ['County SE', null], ['COUNTY N', null], ['Out Of Area', null], ['535', null], ['1040134256028', null],
      ['Incorporated', null], ['INCORPORATED', null], ['UINCORPORATED', null], ['UNIINCORPORATED', null], ['<Null>', null], ['null', null], ['Nulltown', 'Nulltown'],
      ['Vail Area', 'Vail'], ['Mammoth Lakes Area', 'Mammoth Lakes'], ['Chugach Census Area', 'Chugach Census Area'], ['Annex', 'Annex'], ['County Line', 'County Line'], ['Garza-Salinas II', 'Garza-Salinas II'],
    ]
    expect((await cleaned('US', towns.map(([town]) => ['5', 'Main St', town]))).map(row => row[2])).toEqual(towns.map(([, town]) => town))
  })

  it('names a town without its state, ZIP code, remarks and stray marks', async () => {
    const towns: Array<[string, string | null]> = [
      ['SILVER CITY, NM', 'SILVER CITY'], ['MIDKIFF 79755', 'MIDKIFF'], ['DRAPER CITY (SL CO)', 'DRAPER CITY'], ['Rockport ( Lamar)', 'Rockport'], ['HOLLISTER,', 'HOLLISTER'],
      ['GULF PARK ESTAT*', 'GULF PARK ESTATES'], ['BR0WNSBORO', 'BROWNSBORO'], ['Weatherf0rd', 'Weatherford'], ['79714', null], ['1-WS-2', null],
      // Names with a digit or a comma of their own.
      ['T7 R9 NWP', 'T7 R9 NWP'], ['Salem, Mannington Township', 'Salem, Mannington Township'], ['St. Louis', 'St. Louis'],
    ]
    expect((await cleaned('US', towns.map(([town]) => ['5', 'Main St', town]))).map(row => row[2])).toEqual(towns.map(([, town]) => town))
  })
})
