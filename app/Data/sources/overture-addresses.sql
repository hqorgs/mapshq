-- Overture addresses theme (#22) to the staging schema (#21, docs/data/staging-schema.md).
--
-- Placeholders: {{input}} is the release's address files, {{country}} the ISO code.
-- Supported Overture schema: 2.x (checked by app/Data/sources/index.ts before this runs).
--
-- Address levels: Overture lists them from the largest unit down, and how many there are depends
-- on the country (France has one, the commune). The last level is the locality; with two or more,
-- the first is the region; with three or more, the second is the district.
--
-- In the United States, Canada and Germany the first level is always the state, province or Land, and
-- a record can stop there: 24.0M of the 126.2M US rows of 2026-11-18.0 name only the state (#22). Such
-- a level is the region, never the city; the city is the postal city, which most of those rows carry.
--
-- Per-record source: schema 2.0 made `sources` a list of per-property entries carrying the
-- provider, dataset and licence. The entry for the whole feature (empty or NULL `property`) names
-- the dataset; staging maps it to a DataSource slug (app/Data/sources/overture.ts).
--
-- Czech records keep the registry number in `number` and the number along the street in `unit`; the
-- address is both, `677/10` (#241). Slovak records already come that way. A Czech village without street
-- names is addressed by its own name, `Korce 27, 472 01 Dubá`, and every village of a municipality counts
-- its houses from 1. The village is in `postal_city` and becomes the street, unless it has the
-- municipality's name (1.4M of 3.0M rows have no street, #347).
--
-- Greenland's records list the town first and the municipality after it (`Nuuk`, `Kommuneqarfik
-- Sermersooq`), and their `unit` is the building number painted on every house there (`B-2991`), which
-- names the building and is no flat. In a settlement the house number already is that number.
--
-- Croatian records of a street with a number in its name took that number for the house's, and left the
-- rest of the line in the place: `Ulica 53`, 53, `2 Korčula` is number 2 in Korčula, and `Ulica 108.
-- brigade ZNG`, 108., `brigade ZNG 63 Sibinj` is number 63 in Sibinj. `misread` puts the 10,415 rows of
-- 2026-11-18.0 right: the place must repeat what follows the number in the street, then name a house and a town.
--
-- Estonia gives a small place in a village as one name, `Külitse alevik,Ülase väikekoht` (42,710 rows):
-- the place is where another address has its street (#293). Its register names the land of a road too, where
-- others have a house number: `Kase tänav L2`, `Narva maantee T100`, `39 Tartu-Jõgeva-Aravete tee` (about 70,000 rows).
-- That is the street, and no house on it (#451).
--
-- Portugal has `N 11` (número) in 4,526 rows for number 11 (#294). A mailbox stands for the house number of a
-- rural address (`CCI 103`, `CP 1450`; about 9,900 rows), and `S N` is no number. Its register shortens the street's type and the titles
-- in a name (`PCT NSA SRA DO CARMO`, `R D JOÃO V`), and they are written out (#321): an `S` before a woman's name is
-- Santa and before a vowel Santo, a `D` is Dom or Dona only before a first name (`R LUÍS D OLIVEIRA`). A last word
-- is left alone: `R D` and `R S` are streets named by a letter.
--
-- Mexico's register writes `OTRO` (other) or `SIN REFERENCIA` for a street type it has none for:
-- `OTRO CARRETERA NACIONAL` is Carretera Nacional (#302).
--
-- Toronto's numbers with a letter or a fraction were decimals once: `624.0 A` is 624 A, `345.0 1/2` is
-- 345 1/2 (#292).
--
-- Statistics Canada puts a street's type after its name, numbered roads included: `6 HWY` is Highway 6 and
-- `19 RTE` Route 19 (about 100,000 rows). `16114 2 HWY` is a rural site, 16114 Highway 2. So are named ones:
-- `County 23 RD` is County Road 23, `Perth 72 LINE` Perth Line 72 (#331); not where the number is the name's own
-- (`No. 5 RD` in Richmond, `Line 6 RD`, `Old Route 5 RD`). Prince Edward Island puts the route in the name,
-- `Blooming Point - RTE 218 RD`: that is Blooming Point Road, and Route 218 its other name.
-- French puts the type first, and the register does in Quebec but not elsewhere: `Curry RUE` in New Brunswick is
-- rue Curry (3,900 streets), written as Quebec's are. `1re AV` keeps its order, and so does Quebec's `Grande ALLÉE`.
--
-- Baden-Württemberg gives a building without a house number eight digits of its own (`Alte Straße`,
-- 49532163; 291,793 rows). It has a street and no number.
--
-- Cologne puts the letters of its district behind a name that several have (`Germaniastr. Po` in Porz, 24,000 rows on
-- 600 streets), and Aurich and its neighbours put them between dashes (`Esenser Postweg-Df-`). Nobody writes them (#375).
--
-- Four towns of the Wesermarsch cut a street in parts by its house numbers, `Jader Straße (27-59,26-46)`, and give
-- each house the part it is in; around Stade that is `Stellenfleth (Hs.Nr. 1-52)`.
-- Lübeck's courts have their gate's number behind the street, and the house's own in `number`: `Rosenstraße 25/`
-- and 3 is Rosenstraße 25/3 (#405).
--
-- Some records of Poland, France and Italy have the type or title twice (`Plac Plac Wojska Polskiego`), and Serbia
-- has `NAZIV ULICE NIJE UPISAN` where no street name is recorded.
--
-- Austria gives a plot without a house number the number of its parcel (`GNR 4600/3`), or says what it is near
-- (`neben 11d`): 18,700 rows with a street and no number.
--
-- Spain's register gives a street's type as a code, and names its streets back to front. `spanish` and the
-- steps after it write about 1.3M of the 15.6M rows of 2026-12-16.0 the way people do:
--   * A code with two meanings was written out as both: `ALDEA, ALAMEDA REQUEJO` is the hamlet Requejo.
--     A calleja is a callejon and a pasaje a pasadizo, so those keep one; the others say nothing certain.
--   * In the Balearics a street without a known type became a `PUERTO`: 282,610 rows, `PUERTO MANACOR` for
--     Carrer de Manacor. Most are a carrer, one in seven is not, so the name is shown without a type.
--   * The article comes last, after a comma, in brackets or bare: `CALLE CAÑADA, LA`, `CALLE LOMA (DE LA)`,
--     `AVENIDA ROBLES DE LOS`. Other brackets are places (`(CENERO)`, a parish of Gijón) and stay. Names are
--     cut at 25 letters, where a last `DE LA` may have lost its noun, so without a comma only shorter ones
--     turn. A last `A`, `O` or `SA` can be a block or a company and stays.
--   * Zaragoza and Lugo file people by surname: `CALLE UNAMUNO, MIGUEL DE`. Elsewhere what follows the comma goes
--     first when it ends in `DE` (`CALLE ORDESA, VALLE DE`) or starts with a first name or a title (`CALLE FLEMING, DOCTOR`).
--   * A type given twice is one: `DISEMINADOS DISEMINADO P019`, `CARRETERA CRTA DEL RINCON`, `CALLE CARRER B` (#430).
--   * The village is behind a semicolon (`CALLE UNICA; VILAMUR`): it goes in brackets, `Calle Unica (Vilamur)`.
--   * Two languages in one name (62,000 rows in València and Navarre) are the street's name and its other one.
-- What was left out is kept in `street_alt`, for search only.
--
-- Italy's register types an accent as an apostrophe or a backtick after the letter: `PIAZZA LIBERTA'`,
-- `LOCALITA' CANNAS`, `VIA NICOLO` FERRACCIU` (1.03M of 26.8M rows). Words of four letters and more get their
-- accent back; `CA'`, `DE'` and `FRA'` are shortened words that end in an apostrophe. `D' UNGHERIA` is D'Ungheria.
-- Folding drops accents and apostrophes alike, so the street ids stay. `VIA PROVINCIALE PROVINCIALE` says its kind twice.
--
-- US counties and states pack more into a line than its street (#307), and the steps from `us_line` on take it apart:
--   * The flat: `CENTRAL PARK DR APT 2421` was a street of its own, 29,000 of them in California and Florida.
--     Orange County, Florida, has it behind the house number: `55 2205` is number 55, flat 2205 (190,748 rows).
--   * The type or direction twice: `SW RODGERS AVE AVE SW` (DeSoto County, Florida), `Grand Ave Avenue`.
--   * Remarks in brackets (`LINK RD (NO ACCESS)`), and `<Null>` for an empty field.
--
-- Quebec has the flat behind the house number too (`221 101` in 8,379 rows), and Belgium joins them with a line:
-- `46_2` is flat 2 of number 46 (16,128 rows, many of houses with no row of their own).
--
-- Charleroi puts the letters of its section behind the name (`Rue de la Paix (MT)`, 20,522 rows). It becomes the
-- postal city, as the register's own postcodes confirm: MT is 6061, Montignies-sur-Sambre.
--
-- Mexico's register repeats the type in 158,000 rows (`CALLE CALLE DEL QUINTO SOL`), also shortened or without its
-- accent (`AVENIDA AV. HIDALGO`), and calls 430,000 addresses' street a `CALLE` before what it really is
-- (`CALLE AVENIDA MORELOS`, #352): that is Avenida Morelos, and the register's name stays in `street_alt`. So does a
-- street's second name, which 144,000 rows have in brackets or behind a comma: Eje Vial 2 Poniente (Gabriel Mancera) is
-- Gabriel Mancera to everyone, and `(16)` in Ciudad Victoria is Calle 16 (#354). It says `SIN VALOR`,
-- `* SN` or `LOTE BALDIO` (vacant lot) where there is no number. Behind the number it writes the one before in
-- brackets (`16(202)`, about 80,000 rows), the block and lot (`8-MZ 11 LOTE 8`) or the floor (`56ALTOS`), and behind
-- `SN` a lot or a mark of its own (`SN,LOTE10`, `SN,L5`): people type the number, and the rest is no part of it.
--
-- Canada's register ends a street in Canada Post's symbol for its type (#317). The usual ones (`ST`, `BLVD`) are
-- read as they are; `Marina LANDNG SE`, `Queensville SIDERD W` and `Alison Korn PVT` are nothing people type, so they
-- are written out, and a type that is a whole word (`Ninth LINE`) loses its capitals. Geneva writes the person a
-- street is named after in capitals (`Chemin MASSENET`), and Serbia runs a date together (`7.JULA`).
-- In Finland 1,736 houses have their number behind the street's name and nowhere else (`Koivusaarentie 90B`),
-- some once more in `number`. A short word before it (`Kp 9`) is a road's own name.
--
-- Overture carries no point placement and no lifecycle, so every row is `unknown` and not retired.
WITH source AS (
  SELECT * REPLACE (CASE WHEN ca_route.route <> '' THEN ca_route.name || ' ' || ca_route.type WHEN fi_house THEN fi.name
        WHEN court.name <> '' THEN court.name
        WHEN parted.name <> '' AND regexp_extract(trim(number), '^\d+')::INTEGER BETWEEN list_min(part_numbers) AND list_max(part_numbers) THEN parted.name
        WHEN country = 'RS' AND trim(street) ILIKE 'naziv ulice nije upisan' THEN NULL
        -- `Vuorlahdentie rak 2`: a building of the plot, 205 streets (#430).
        WHEN country = 'FI' AND nullif(trim(number), '') IS NOT NULL AND regexp_matches(trim(street), '\p{L}{4,} rak\.? ?\d+$', 'i') THEN regexp_replace(trim(street), ' rak\.? ?\d+$', '', 'i')
        WHEN village.name <> '' THEN CASE WHEN regexp_matches(village.part, '^(rue|voie|route|chemin|allée|impasse|place|avenue|résidence|lotissement|hameau)\b', 'i') THEN village.name || ' - ' || village.part ELSE village.name END
        -- Istria's streets in Croatian and Italian, where the two are the same word: `Montiron - Montiron`, `Galići - Galici` (#430).
        WHEN country = 'HR' AND regexp_matches(trim(street), '^[^\d-]+ - [^\d-]+$') AND lower(strip_accents(split_part(trim(street), ' - ', 1))) = lower(strip_accents(split_part(trim(street), ' - ', 2))) THEN split_part(trim(street), ' - ', 1)
        -- The kind shortened and once more (`Imp Impasse du Mas Azor`, `R R DOUTOR JAIME GOULART`), or behind two spaces.
        WHEN country = 'FR' AND regexp_matches(strip_accents(trim(street)), '^(((rte|route) +route)|((imp|impasse) +impasse)|((av|ave|avenue) +avenue)|((all|allee) +allee)|((pas|passage) +passage)|(lot +lot)|(lieu +lieu)|(parc +parc)|(parvis +parvis)|(sente +sente)|(chaussee +chaussee)|(ecluse +ecluse)|(zone +zone))[ -]\S', 'i')
          OR country = 'PT' AND regexp_matches(strip_accents(trim(street)), '^((r +r)|((r|rua) +rua)|(av +av)|((av|avenida) +avenida)|(estr +estr)|((estr|estrada) +estrada)|(tv +tv)|((tv|travessa) +travessa)|(lg +lg)|((lg|largo) +largo)|(pc +pc)|((pc|praca) +praca)|(bairro +bairro)|(painel +painel)) +\S\S', 'i')
        THEN regexp_replace(trim(street), '^\S+ +', '')
        WHEN country = 'IT' AND regexp_matches(trim(street), '^(localit(a''|à) loc|vicolo (vic|v\.lo))\.? \S', 'i') THEN regexp_replace(trim(street), '^(\S+) \S+ ', '\1 ')
        WHEN country IN ('PL', 'FR', 'IT', 'PT') AND regexp_matches(split_part(trim(street), ' ', 1), '^(gen\.|kpt\.|płk|ks\.|św\.|plac|aleja|rue|route|place|chemin|avenue|allée|impasse|lotissement|boulevard|résidence|hameau|voie|quai|cours|sentier|clos|cité|domaine|villa|square|passage|via|viale|piazza|vicolo|strada|corso|contrada|circonvallazione|circumvallazione|rua|avenida|travessa|largo|praceta|praça|bairro|beco|estrada|calçada|alameda|rotunda|cais|caminho|quinta|urbanização|loteamento|lugar|pátio|località|localita''|galleria|corte|salita|piazzetta|vico|podere|cascina|zona)$', 'i')
          AND lower(split_part(trim(street), ' ', 1)) = lower(split_part(trim(street), ' ', 2)) AND split_part(trim(street), ' ', 3) <> ''
        THEN CASE WHEN country = 'FR' THEN regexp_replace(substr(trim(street), length(split_part(trim(street), ' ', 1)) + 2), '^(\S+ .*\S) (abd|psb)$', '\1', 'i') ELSE substr(trim(street), length(split_part(trim(street), ' ', 1)) + 2) END
        -- The kind once more, shortened (`Route Rte Du Stade`), and a name that is one word twice (`Village Village`, #430).
        WHEN country IN ('FR', 'PT') AND regexp_matches(strip_accents(trim(street)), '^(route rte|boulevard bd|allee all(ee)?|avenue ave?|impasse imp|chemin che?|place pl|estrada estr|avenida ave?|travessa trav?|praca pc)\.? \S', 'i')
        THEN regexp_replace(trim(street), '^(\S+) \S+ ', '\1 ')
        WHEN country IN ('FR', 'PT', 'IT') AND regexp_matches(trim(street), '^\p{L}{4,} \p{L}+$') AND lower(split_part(trim(street), ' ', 1)) = lower(split_part(trim(street), ' ', 2)) THEN split_part(trim(street), ' ', 1)
        -- Marks of a few towns' files, and no part of the name (#477): `Rue de Pontoise Abd`, Cholet's `Psb`, `None la Combrie`.
        WHEN country = 'FR' AND regexp_matches(trim(street), '^\S+ .*\S (abd|psb)$', 'i') THEN regexp_replace(trim(street), ' \S+$', '')
        WHEN country = 'FR' AND trim(street) LIKE 'None _%' THEN substr(trim(street), 6)
        -- Trets and other towns number their lanes by the metre (`Test Fontenils métrique`, `Chemin du Clôt partie métrique`), and Marseille has the side arms of a street apart.
        WHEN country = 'FR' AND regexp_matches(trim(street), '^\S+ .*\S m[ée]trique$', 'i') AND NOT regexp_matches(trim(street), 'syst[èe]me m[ée]trique$', 'i') THEN regexp_replace(trim(street), '( partie)? \S+$', '', 'i')
        WHEN country = 'FR' AND address_levels[len(address_levels)].value ILIKE 'marseille%' AND regexp_matches(trim(street), ' ramifi[ée]+$', 'i') THEN regexp_replace(trim(street), ' \S+$', '')
        ELSE street END AS street,
      CASE WHEN fi_house THEN replace(fi.house, ' ', '') WHEN court.name <> '' THEN court.house || '/' || trim(number) ELSE number END AS number),
    CASE WHEN country = 'HR' THEN instr(' ' || trim(street) || ' ', ' ' || trim(number) || ' ') ELSE 0 END AS number_at
  FROM (SELECT *, CASE WHEN country = 'FI' THEN regexp_extract(trim(street), '^(\D*\p{L}{4,}) (\d{1,4} ?[A-Za-z]?)$', ['name', 'house']) END AS fi,
    -- Pontorson writes the village, the postcode and the town behind the street: `Le Haut Verdun - Vessey 50170 Pontorson` (#430).
    CASE WHEN country = 'FR' AND (regexp_matches(street, '(?: |- ?|\p{L})\d{5} \p{L}') AND ends_with(lower(trim(street)), ' ' || lower(trim(address_levels[len(address_levels)].value)))
        OR regexp_matches(trim(street), '\S - \p{Lu}[\p{L}''’ \-]* \d{5}$'))
      THEN regexp_extract(trim(street), '^(\S.*?)(?: - (\p{Lu}[\p{L}''’]*(?:[ -][\p{L}''’]+)*))? ?(?:- ?)?\d{5}(?: \p{L}\D*)?$', ['name', 'part']) END AS village,
    coalesce(country = 'FI' AND struct_extract(fi, 'house') <> '' AND (coalesce(trim(number), '') = '' OR lower(replace(number, ' ', '')) = lower(replace(struct_extract(fi, 'house'), ' ', ''))), false) AS fi_house,
    CASE WHEN country = 'CA' THEN regexp_extract(trim(street), '^(.+?) - R(?:TE|te) (\d+[A-Za-z]?) (\p{L}+(?: [NSEW]{1,2})?)$', ['name', 'route', 'type']) END AS ca_route,
    CASE WHEN country = 'DE' AND regexp_matches(trim(number), '^\d') THEN regexp_extract(trim(street), '^(.*\p{L}\.?) (\d+[a-z]?)/$', ['name', 'house']) END AS court,
    CASE WHEN country = 'DE' AND regexp_matches(trim(number), '^\d{1,4}\D?') AND contains(street, '-') THEN regexp_extract(trim(street), '^([^\d(]*\p{L}\.?) ?\(?(?:Hs\.? ?Nr\.? ?)?(\d+[a-z]?(?:-\d+[a-z]?)?(?:, ?\d+[a-z]?(?:-\d+[a-z]?)?)*)\)?$', ['name', 'numbers']) END AS parted,
    CASE WHEN struct_extract(parted, 'numbers') <> '' THEN list_transform(regexp_extract_all(struct_extract(parted, 'numbers'), '\d+'), lambda n: n::INTEGER) END AS part_numbers,
    -- 21,000 rows have no town and the province where it would be (`NS`).
    country = 'CA' AND len(address_levels) = 2 AND nullif(trim(address_levels[1].value), '') IS NULL AND regexp_matches(trim(address_levels[2].value), '^(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)$') AS ca_no_town FROM read_parquet({{input}}))
  WHERE country = {{country}}
), split AS (
  SELECT *, CASE WHEN number_at > 0 THEN trim(substr(trim(street), number_at + length(trim(number)))) END AS after_number
  FROM source
), records AS (
  SELECT *, CASE WHEN after_number IS NOT NULL AND starts_with(trim(address_levels[len(address_levels)].value), after_number)
    THEN regexp_extract(trim(substr(trim(address_levels[len(address_levels)].value), length(after_number) + 1)), '^(\d\S*(?: [A-Za-z])?) (\D.*)$', ['house', 'town']) END AS misread
  FROM split
), spanish AS (
  SELECT *, CASE WHEN country <> 'ES' OR street IS NULL THEN NULL
    WHEN trim(street) LIKE 'PUERTO %' AND bbox.xmin > 1 AND bbox.ymin BETWEEN 38.5 AND 40.2
    THEN {'code': 'CARRER', 'kind': '', 'name': trim(substr(trim(street), 8))}
    WHEN regexp_matches(trim(street), '^(ALDEA, ?ALAMEDA|ENTRADA, ?ENSANCHE|CONCEJO, ?COLEGIO|PUERTO, ?PORTILLO|RINCON, ?RINCONADA|CAMPA, ?CAMPO|HUERTA, ?HUERTO|LADO, ?LADERA|COLEGIO, ?CIGARRAL) .')
    THEN {'code': regexp_extract(trim(street), '^\w+, ?(\w+) ', 1), 'kind': '', 'name': regexp_replace(trim(street), '^\w+, ?\w+ ', '')}
    WHEN regexp_matches(trim(street), '^(CALLEJA, ?CALLEJON|PASAJE, ?PASADIZO) .')
    THEN {'code': if(trim(street) LIKE 'CALLEJA%', 'CALLEJA', 'PASADIZO'), 'kind': if(trim(street) LIKE 'CALLEJA%', 'CALLEJON', 'PASAJE'), 'name': regexp_replace(trim(street), '^\w+, ?\w+ ', '')}
    -- Archena and Navalosa have a line for the space: `CALLE CARMEN_DEL`.
    ELSE {'code': '', 'kind': split_part(trim(street), ' ', 1), 'name': replace(trim(substr(trim(street), length(split_part(trim(street), ' ', 1)) + 1)), '_', ' ')} END AS es
  FROM records
), turned AS (
  SELECT *, CASE WHEN es IS NULL THEN NULL
    WHEN address_levels[len(address_levels)].value IN ('Zaragoza', 'Lugo', 'San Mateo de Gállego', 'Quinto', 'Nuez de Ebro', 'Gelsa')
      AND regexp_matches(es.name, '^[^,;()\-]+, \p{L}{3,}( \p{L}+)*$') AND NOT regexp_matches(es.name, ', (LAS|LOS|DEL|DAS|DOS)\b| (GRP|SGR)$')
    THEN regexp_replace(es.name, '^([^,]+), (.+)$', '\2 \1')
    WHEN regexp_matches(es.name, '^[^,;()]+, ?[\p{L}.]+(?: [\p{L}.]+)* (?:DE|DEL|DELS|DES|DE LA|DE LOS|DE LAS|DE LES|DO|DA|DOS|DAS|D'')$')
      OR regexp_matches(strip_accents(es.name), '^[^,;()]+, ?(?:(?:JOSE|JUAN|JOAN|JAUME|JOSEP|LUIS|PEDRO|PABLO|PAU|MANUEL|MIGUEL|ANTONIO|ANTONI|FRANCISCO|FRANCESC|FCO|RAFAEL|RAMON|FERNANDO|FEDERICO|CARLOS|ENRIQUE|EDUARDO|EMILIO|ANGEL|ANDRES|ALFONSO|ALEJANDRO|ALBERTO|JOAQUIN|JOAQUIM|JORGE|JULIO|JULIAN|GABRIEL|GREGORIO|GUILLERMO|IGNACIO|ISAAC|JACINTO|MARIANO|MARTIN|NICOLAS|PIO|RICARDO|SALVADOR|SANTIAGO|SEBASTIAN|TOMAS|VICENTE|VICTOR|MARIA|ANA|CARMEN|CLARA|CONCEPCION|EMILIA|ISABEL|ROSALIA|TERESA|BENITO|DIEGO|DOMINGO|FELIPE|RAMIRO|LEOPOLDO|AGUSTIN|ADOLFO|BLAS|CRISTOBAL|HERNAN|LOPE|GASPAR|GONZALO|GUSTAVO|JAIME|LEON|MARCELINO|SEVERO)\b[.\p{L} ]*|DOCTORA?|DR|GENERAL|PADRE|MAESTRO|POETA|PINTOR|ESCULTOR|CAPITAN|ALCALDE|PROFESORA?|OBISPO|CARDENAL|HERMANOS|MARQUES|CONDE|DON|DOÑA|DONA|SAN|SANTA|SANT|SANTO|INGENIERO|ARQUITECTO|COMANDANTE|CORONEL|ALMIRANTE)[.]?$')
    THEN replace(regexp_replace(es.name, '^([^,]+), ?(.+)$', '\2 \1'), ''' ', '''')
    WHEN regexp_matches(es.name, '^[^()]+ ?\((?:(?:DE|DA|DO) )?(?:LA|EL|LAS|LOS|LES|ELS|O|A|OS|AS)\)$|^[^()]+ ?\((?:DE|DEL|DELS|DA|DO|DAS|DOS)\)$')
    THEN regexp_replace(es.name, '^([^()]+?) ?\((.+)\)$', '\2 \1')
    WHEN es.name LIKE '%,%'
    THEN replace(regexp_replace(es.name, '^([^,]+), ?((?:(?:DE|DA|DO|A) )?(?:LA|EL|LAS|LOS|LES|ELS|ES|SA|SES|O|A|OS|AS)|DE|DEL|DELS|DES|DA|DO|DAS|DOS|D''|DE L''|L'')( ?- .*| \(.*)?$', '\2 \1\3'), ''' ', '''')
    WHEN regexp_matches(es.name, '^\S.* (?:D|L|DE L)''$') THEN regexp_replace(es.name, '^(.+?) (D|L|DE L)''$', '\2''\1')
    WHEN length(es.name) < 24 THEN regexp_replace(es.name, '^(.+?) ((?:DE )?(?:LA|EL|LAS|LOS|LES|ELS|SES)|DE SA|DE NA|DE|DEL|DELS|DES|DA|DO)$', '\2 \1')
    -- The register cuts names at 25 characters. `CORTS VALENCIANES DE LES` is whole; `CELESTINO FERNANDEZ DE LA` lost its Vega.
    ELSE regexp_replace(es.name, '^(.+?) (DE (?:LES|LOS))$', '\2 \1') END AS es_name
  FROM spanish
), named AS (
  SELECT *, CASE WHEN es IS NULL THEN NULL
    -- `PLAZA LA` and `RIBERA LA` are La Plaza and La Ribera.
    WHEN es.kind <> '' AND es.name IN ('LA', 'EL', 'LAS', 'LOS') THEN es.name || ' ' || es.kind
    WHEN es_name = '' OR es.kind IN (split_part(es_name, ' ', 1), split_part(es_name, ' ', 1) || 'S') THEN coalesce(nullif(es_name, ''), es.kind)
    -- The kind once more, in the other language of the place (`CALLE CARRER B`, `PASEO PASSEIG`) or shortened (`CARRETERA CRTA DEL RINCON`).
    -- `PLAZA PL IND SANTA ISABEL` is an industrial estate's: not read. `CALLE RUA` alone is the name of a street in many towns of Castile.
    WHEN regexp_matches(es.kind || ' ' || es_name, '^(CALLE (CARRER|RUA|RÚA)|PASEO (PASSEIG|PASSEO)|AVENIDA AVINGUDA|PLAZA (PLAÇA|PRAZA)|CAMINO (CAMIÑO|CAMI|CAMÍ)|CARRETERA ESTRADA)( |$)') AND es_name NOT IN ('RUA', 'RÚA') THEN es_name
    WHEN regexp_matches(strip_accents(es.kind || ' ' || es_name), '^(CARRETERA (CRTA|CTRA|CARRETERA)|URBANIZACION (URB|URBANIZACION)|PLAZA (PLZ|PZA|PLAZA)|AVENIDA (AVDA|AVD|AV|AVENIDA)|CAMINO (CNO|CAMINO)|CALLE (CL|CALLE)|TRAVESIA (TRAV|TRVA|TRAVESIA)|EXTRARRADIO EXTRARRADIO|LUGAR LUGAR|DISEMINADOS? DISEMINADOS?)[.,]?[ -]+\w\w')
    THEN es.kind || ' ' || regexp_replace(es_name, '^[^ .,-]+[.,]?[ -]+', '')
    -- A street that is only a number or a letter needs a word before it.
    WHEN es.code = 'CARRER' AND regexp_matches(es_name, '^\P{L}*\p{L}?\P{L}*$') THEN 'CARRER ' || es_name
    WHEN es.code = 'CARRER' THEN regexp_replace(es_name, '^(?:(?:de|del|dels|des|en|na) |d['']en |d['']es |d[''])+(.)', '\1', 'i')
    ELSE trim(es.kind || ' ' || es_name) END AS es_street
  FROM turned
), spoken AS (
  -- Navarre and València name a street in both languages: `CALLE / KALEA SANTIAGO / DONE JAKUE`, `CALLE COVA SANTA / CUEVA SANTA`.
  SELECT *, CASE WHEN es_street LIKE '% / %' THEN regexp_extract(es_street, '^(\w+)(?: / (\p{L}+))? ([^/]+?)(?: / ([^/]+))?$', ['type', 'other_type', 'name', 'other_name']) END AS two
  FROM named
), one_named AS (
  SELECT * REPLACE (CASE WHEN two.name <> '' THEN two.type || ' ' || two.name
      -- Galicia's hamlets come with their parish: `LUGAR VILAR - PQ VILELA`, `LUGAR PASCAIS - PQ PASCAIS`.
      WHEN regexp_matches(es_street, '^\w+ .+ - PQ .') THEN if(regexp_replace(split_part(es_street, ' - PQ ', 1), '^\w+ ', '') = split_part(es_street, ' - PQ ', 2), split_part(es_street, ' - PQ ', 1), replace(es_street, ' - PQ ', ' - '))
      -- `CARRETERA CO - 743` is the CO-743.
      WHEN es_street LIKE 'CARRETERA %' THEN regexp_replace(es_street, '^(CARRETERA [A-Z]{1,3}) - (\d)', '\1-\2')
      ELSE es_street END AS es_street),
    -- Basque puts the type last, and a name that has its own (`KALE NAGUSIA`) needs none.
    CASE WHEN two.other_type <> '' THEN coalesce(nullif(two.other_name, ''), two.name) || ' ' || two.other_type
      WHEN regexp_matches(two.other_name, '\b(KALEA?|PLAZA|HIRIBIDEA|ETORBIDEA|BIDEA|PASEALEKUA)\b') THEN two.other_name
      WHEN two.other_name <> '' THEN two.type || ' ' || two.other_name END AS es_other
  FROM spoken
), accented AS (
  SELECT *, CASE WHEN country = 'IT' AND regexp_matches(street, '[`´’'']')
    THEN replace(replace(replace(replace(replace(replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(trim(street),
      '[`´’]', '''', 'g'),
      '\b(D|L|S|SANT|\p{L}*LL)'' +', '\1''', 'g'),
      '\b(ANDR|JOS|PERCH|VENTITR)E''( |$)', '\1É\2', 'g'),
      '(\p{L}{3}[AEIOU])''( |$|[,.\-])', '\1<accent>\2', 'g'),
      'CASA<accent>', 'CASA'''), 'A<accent>', 'À'), 'E<accent>', 'È'), 'I<accent>', 'Ì'), 'O<accent>', 'Ò'), 'U<accent>', 'Ù') END AS it_street
  FROM one_named
), american AS (
  SELECT *, CASE WHEN country = 'US'
    -- A line all in brackets keeps them, and is no name.
    THEN trim(regexp_replace(regexp_replace(regexp_replace(street, '<null>', ' ', 'gi'), '(\S.*?)(?:\([^)]*\)|\([^)]*$)', '\1 ', 'g'), '\s+', ' ', 'g')) END AS us_line
  FROM accented
), housed AS (
  SELECT *,
    CASE WHEN country = 'EE' AND nullif(trim(street), '') IS NULL
      THEN nullif(regexp_extract(trim(number), '^(?:\d+ )?(\S.* (?:tänav|tee|maantee|puiestee|põik|allee|plats|väljak|külatee|jalgtee|kõnnitee|kergtee|kergliiklustee|jalgrattatee|kõrvalmaantee|põhimaantee|tugimaantee|ringtee|ühendustee|juurdepääsutee|liiklustee|teerada|käik|kaar|tn|mnt|pst))(?: [A-Z]\d+[A-Za-z]?)?$', 1, 'i'), '') END AS ee_road,
    regexp_extract(us_line, '^(.+?) ((?:(?:(?:APT|UNIT|STE|SUITE|SPC|SPACE|BLDG|BUILDING|TRLR|TRAILER|LOT)(?: ?#? ?[A-Z]{0,2}-?\d[\w\-/]*| #?[A-Z])|# ?(?:[A-Z]{0,2}-?\d[\w\-/]*|[A-Z]))(?: |$))+)$', ['street', 'unit'], 'i') AS flat,
    CASE WHEN country IN ('US', 'CA') THEN regexp_extract(trim(number), '^(\d+) -?(\d+[A-Z]?|[A-Z]-?\d+|(?:SPC|SPACE|STE|SUITE|APT|UNIT|BLDG|LOT|TRLR|RM|CASITA) .+)$', ['house', 'unit'], 'i')
      WHEN country = 'MX' THEN regexp_extract(trim(number), '^(\d+[A-Z]?)(?:[ -]*)((?:MZA? ?\w+ ?)?LOTE ?\w+|MZA? ?\w+|LOCAL ?\w+|ALTOS|BAJOS)$', ['house', 'unit'])
      WHEN country = 'BE' THEN regexp_extract(trim(number), '^(\d+[A-Za-z]*)_(\w+)$', ['house', 'unit'])
      -- A house, block or entrance of a plot behind its number: `12 CASA 3`, `5 BL 2`, `9 C09` (9,000 rows, #321); a ground floor or a lot, `33 R C`, `65 LT B` (2,000, #408).
      WHEN country = 'PT' THEN regexp_extract(trim(number), '^(\d+[A-Z]?) ((?:CASA|BLOCO|BL|ENTRADA|ENT|EDIFICIO|ED|LOJA|LJ|HAB|FRACAO|LT|LOTE|[A-Z]) ?\d+[A-Z]?|(?:LT|LOTE) ?[A-Z]|R ?C|CASA|ANEXO)$', ['house', 'unit'])
      -- A mobile home or a building of a large plot: `239horizon51`, `152bât 47` (13,500 rows). `40bis 2` is none.
      WHEN country = 'FR' AND NOT regexp_matches(trim(number), '^\d+(bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies)( |\d)', 'i')
      THEN regexp_extract(trim(number), '^(\d+)(\p{L}{3,} ?\d+\p{L}?|\p{L}{3,} \p{L}{1,2})$', ['house', 'unit']) END AS pair
  FROM american
), worded AS (
  SELECT *, str_split(coalesce(nullif(flat.street, ''), us_line), ' ') AS w FROM housed
), once_named AS (
  -- Two counties of California write the whole name twice: `EGAN EGAN ST`, `HWY 4 HWY 4` (99% of Calaveras, #353). Elsewhere
  -- a name said twice is the name: Fee Fee Road, Paw Paw Pike.
  SELECT * REPLACE (CASE WHEN country = 'US' AND len(w) >= 2 AND list_has_any(list_transform(sources, lambda s: s.dataset), ['us/ca/calaveras', 'us/ca/lassen'])
      AND lower(array_to_string(w[1:len(w) // 2], ' ')) = lower(array_to_string(w[len(w) // 2 + 1:len(w) // 2 * 2], ' '))
    THEN w[len(w) // 2 + 1:] ELSE w END AS w)
  FROM worded
), once_directed AS (
  SELECT * REPLACE (CASE WHEN len(w) >= 5 AND lower(w[1]) IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AND lower(w[1]) = lower(w[-1]) AND lower(w[-2]) = lower(w[-3])
      THEN w[1:len(w) - 2]
    WHEN len(w) >= 4 AND lower(w[1]) IN ('n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw') AND lower(w[1]) = lower(w[2]) THEN w[2:]
    ELSE w END AS w)
  FROM once_named
), once_typed AS (
  SELECT *, CASE WHEN len(w) >= 3 AND ((lower(w[-1]) = lower(w[-2]) AND list_contains(['avenue', 'ave', 'av', 'street', 'st', 'road', 'rd', 'drive', 'dr', 'lane', 'ln', 'court', 'ct', 'circle', 'cir', 'place', 'pl', 'boulevard', 'blvd', 'trail', 'trl', 'terrace', 'ter', 'highway', 'hwy', 'parkway', 'pkwy', 'loop', 'way'], lower(w[-1])))
      OR list_contains(['ave avenue', 'av avenue', 'st street', 'rd road', 'dr drive', 'ln lane', 'ct court', 'cir circle', 'pl place', 'blvd boulevard', 'trl trail', 'ter terrace', 'hwy highway', 'pkwy parkway', 'lp loop', 'aly alley'], lower(w[-2] || ' ' || w[-1])))
    THEN list_concat(w[1:len(w) - 2], [w[-1]]) ELSE w END AS us_words
  FROM once_directed
), ending AS (
  SELECT *, CASE
    WHEN country = 'CA' THEN regexp_extract(trim(street), '^(.+?) (\p{Lu}{2,})( (?:[NSEWO]|NE|NW|SE|SW|NO|SO))?$', ['name', 'type', 'side'])
    WHEN country = 'CH' THEN regexp_extract(trim(street), '^((?:Allée|Avenue|Boulevard|Chemin|Cour|Impasse|Parc|Passage|Place|Promenade|Quai|Rampe|Route|Rue|Ruelle|Sentier|Square)(?: .+)?) (\p{Lu}{4,})()$', ['name', 'type', 'side']) END AS tail
  FROM once_typed
), written AS (
  -- A name in capitals throughout is cased as a whole when it is shown.
  SELECT *, CASE WHEN tail.type <> '' AND regexp_matches(tail.name, '[\p{Ll}\d]') THEN coalesce(
      CASE WHEN country = 'CA' THEN MAP {'BAY': 'Bay', 'ROW': 'Row', 'RUN': 'Run', 'KEY': 'Key', 'END': 'End', 'PVT': 'Private', 'HTS': 'Heights', 'PK': 'Park', 'PT': 'Point', 'LANDNG': 'Landing', 'SIDERD': 'Sideroad', 'CRSSNG': 'Crossing', 'EXTEN': 'Extension', 'CIRCT': 'Circuit', 'VILLGE': 'Village', 'PTWAY': 'Pathway', 'DRVWAY': 'Driveway', 'LANEWY': 'Laneway', 'PSSGE': 'Passage', 'PASSGE': 'Passage', 'PROM': 'Promenade', 'PRMNDE': 'Promenade', 'RLE': 'Ruelle', 'CROIS': 'Croissant', 'TLINE': 'Townline', 'SUBDIV': 'Subdivision', 'GRNWAY': 'Greenway', 'CONC': 'Concession', 'DIVERS': 'Diversion', 'LKOUT': 'Lookout', 'HARBR': 'Harbour', 'HGHLDS': 'Highlands', 'CTR': 'Centre', 'CNNCTR': 'Connector', 'CRNRS': 'Corners', 'WLKWAY': 'Walkway', 'RDWAY': 'Roadway', 'ESPL': 'Esplanade', 'GTEWAY': 'Gateway', 'CRSSRD': 'Crossroad', 'TRNABT': 'Turnabout', 'TRNRND': 'Turnaround', 'TRNPKE': 'Turnpike', 'RTOFWY': 'Right of Way', 'FRRTE': 'Fire Route', 'GRNDS': 'Grounds', 'LMTS': 'Limits', 'CDS': 'Cul-de-sac', 'PLAT': 'Plateau', 'MTN': 'Mountain', 'RG': 'Range'}[tail.type] END,
      CASE WHEN length(tail.type) >= 4 AND NOT regexp_matches(tail.type, '^([IVXLC]+|ROUTE|HIGHWAY)$') THEN tail.type[1] || lower(tail.type[2:]) END) END AS last_word
  FROM ending
), portuguese AS (
  SELECT *, CASE WHEN country = 'PT' THEN str_split(regexp_replace(trim(street), '\s+', ' ', 'g'), ' ') END AS pt FROM written
), once AS (
  -- `AZ AZINHAGA FONTINHA`, `SIT SITIO DOS JOIOS`: the code repeats the word after it.
  SELECT * REPLACE (CASE WHEN len(pt) > 2 AND (length(pt[1]) BETWEEN 2 AND 6) AND length(pt[2]) >= length(pt[1]) AND strip_accents(pt[2]) = strip_accents(MAP {'R': 'RUA', 'AV': 'AVENIDA', 'TV': 'TRAVESSA', 'PCT': 'PRACETA', 'ESTR': 'ESTRADA', 'LG': 'LARGO', 'URB': 'URBANIZAÇÃO', 'BR': 'BAIRRO', 'CAM': 'CAMINHO', 'SIT': 'SÍTIO', 'SITIO': 'SÍTIO', 'PC': 'PRAÇA', 'BC': 'BECO', 'QTA': 'QUINTA', 'CC': 'CALÇADA', 'MTE': 'MONTE', 'AL': 'ALAMEDA', 'CSL': 'CASAL', 'VR': 'VEREDA', 'CAN': 'CANADA', 'LOTEAM': 'LOTEAMENTO', 'AZ': 'AZINHAGA', 'IMP': 'IMPASSE', 'ALDT': 'ALDEAMENTO', 'VLA': 'VIELA', 'LAD': 'LADEIRA', 'PTO': 'PÁTIO', 'RAMP': 'RAMPA', 'CPO': 'CAMPO', 'VL': 'VILA', 'ESCNH': 'ESCADINHAS', 'ZN': 'ZONA', 'HRD': 'HERDADE', 'QLHA': 'QUELHA', 'ROT': 'ROTUNDA', 'ESC': 'ESCADAS', 'PQ': 'PARQUE', 'JRD': 'JARDIM', 'TERR': 'TERREIRO', 'LEV': 'LEVADA', 'PTE': 'PONTE', 'ENT': 'ENTRADA', 'CCNH': 'CALÇADINHA', 'ARRM': 'ARRUAMENTO', 'VAR': 'VARIANTE', 'RAM': 'RAMAL', 'CRC': 'CIRCULAR'}[pt[1]]) THEN pt[2:] ELSE pt END AS pt)
  FROM portuguese
), unlettered AS (
  -- `R IGREJA A` with the number `A`, `ESTR S SOFIA P` with `P9`: the number's letters again (#435). `ZN A` and `AV D JOÃO I` are called so.
  SELECT * REPLACE (CASE WHEN len(pt) > 2 AND regexp_matches(pt[len(pt)], '^\p{L}{1,4}$') AND regexp_extract(upper(trim(number)), '^(\p{L}+)[ .-]*\d*$', 1) = upper(pt[len(pt)])
        AND NOT list_contains(['ZN', 'ZONA', 'SETOR', 'SECTOR', 'R', 'RUA', 'LT', 'LOTE', 'BLOCO', 'LETRA', 'ANDADOR', 'DESIGNACAO', 'DESIGNAÇÃO', 'NOME'], upper(pt[len(pt) - 1]))
        AND NOT (regexp_matches(pt[len(pt)], '^[IVX]+$') AND regexp_matches(upper(pt[len(pt) - 1]), '^(JO[AÃ]O|PEDRO|CARLOS|LU[IÍ]S|MANUEL|AFONSO|HENRIQUE|FERNANDO|SANCHO|PIO|PAULO)$'))
      THEN pt[:len(pt) - 1] ELSE pt END AS pt)
  FROM once
), in_words AS (
  SELECT *, CASE WHEN pt IS NOT NULL THEN array_to_string(list_transform(pt, lambda word, i: CASE
      WHEN i = len(pt) THEN word
      WHEN word = 'N' AND pt[i + 1] = 'S' AND i + 1 < len(pt) THEN 'NOSSA'
      WHEN word = 'S' AND i > 1 AND pt[i - 1] = 'N' THEN 'SENHORA'
      WHEN word = 'S' AND regexp_matches(pt[i + 1], '^\p{L}{3,}$')
      THEN CASE WHEN regexp_matches(pt[i + 1], 'A$|^(ISABEL|IRENE|CRUZ)$') THEN 'SANTA' WHEN regexp_matches(pt[i + 1], '^[AEIOUÁÉÍÓÚÂÊÔH]') THEN 'SANTO' ELSE 'SÃO' END
      WHEN word = 'D' AND list_contains(['JOÃO', 'JOAO', 'AFONSO', 'HENRIQUE', 'NUNO', 'PEDRO', 'MANUEL', 'DINIS', 'DINIZ', 'ANTÓNIO', 'ANTONIO', 'FRANCISCO', 'JOSÉ', 'JOSE', 'SANCHO', 'LUÍS', 'LUIS', 'CARLOS', 'FREI', 'FR', 'MIGUEL', 'FERNANDO', 'DUARTE', 'VASCO', 'VICENTE', 'AUGUSTO', 'JERÓNIMO', 'JERONIMO', 'RODRIGO', 'DOMINGOS', 'SEBASTIÃO', 'SEBASTIAO', 'DIOGO', 'JORGE', 'FUAS', 'MARTINHO', 'PAIO', 'ÁLVARO', 'ALVARO', 'GONÇALO', 'GONCALO', 'PAULO', 'BOSCO'], pt[i + 1]) THEN 'DOM'
      WHEN word = 'D' AND list_contains(['MARIA', 'LEONOR', 'AMÉLIA', 'AMELIA', 'FILIPA', 'INÊS', 'INES', 'MAFALDA', 'ESTEFÂNIA', 'ESTEFANIA', 'CATARINA', 'TERESA', 'BRITES', 'ISABEL', 'LUÍSA', 'LUISA', 'ANA', 'GLÓRIA', 'GLORIA', 'JOANA', 'BEATRIZ', 'FRANCISCA', 'DELFINA', 'BRANCA', 'CONSTANÇA', 'CONSTANCA', 'URRACA'], pt[i + 1]) THEN 'DONA'
      WHEN i = 1 THEN coalesce(MAP {'R': 'RUA', 'AV': 'AVENIDA', 'TV': 'TRAVESSA', 'PCT': 'PRACETA', 'ESTR': 'ESTRADA', 'LG': 'LARGO', 'URB': 'URBANIZAÇÃO', 'BR': 'BAIRRO', 'CAM': 'CAMINHO', 'SIT': 'SÍTIO', 'SITIO': 'SÍTIO', 'PC': 'PRAÇA', 'BC': 'BECO', 'QTA': 'QUINTA', 'CC': 'CALÇADA', 'MTE': 'MONTE', 'AL': 'ALAMEDA', 'CSL': 'CASAL', 'VR': 'VEREDA', 'CAN': 'CANADA', 'LOTEAM': 'LOTEAMENTO', 'AZ': 'AZINHAGA', 'IMP': 'IMPASSE', 'ALDT': 'ALDEAMENTO', 'VLA': 'VIELA', 'LAD': 'LADEIRA', 'PTO': 'PÁTIO', 'RAMP': 'RAMPA', 'CPO': 'CAMPO', 'VL': 'VILA', 'ESCNH': 'ESCADINHAS', 'ZN': 'ZONA', 'HRD': 'HERDADE', 'QLHA': 'QUELHA', 'ROT': 'ROTUNDA', 'ESC': 'ESCADAS', 'PQ': 'PARQUE', 'JRD': 'JARDIM', 'TERR': 'TERREIRO', 'LEV': 'LEVADA', 'PTE': 'PONTE', 'ENT': 'ENTRADA', 'CCNH': 'CALÇADINHA', 'ARRM': 'ARRUAMENTO', 'VAR': 'VARIANTE', 'RAM': 'RAMAL', 'CRC': 'CIRCULAR'}[word], word)
      ELSE coalesce(MAP {'DR': 'DOUTOR', 'DRA': 'DOUTORA', 'PROF': 'PROFESSOR', 'ENG': 'ENGENHEIRO', 'GEN': 'GENERAL', 'INF': 'INFANTE', 'CAP': 'CAPITÃO', 'CMDT': 'COMANDANTE', 'ALM': 'ALMIRANTE', 'FR': 'FREI', 'COR': 'CORONEL', 'CONS': 'CONSELHEIRO', 'TEN': 'TENENTE', 'VISC': 'VISCONDE', 'MQ': 'MARQUÊS', 'DQ': 'DUQUE', 'ARQ': 'ARQUITETO', 'PE': 'PADRE', 'BRIG': 'BRIGADEIRO', 'COMEND': 'COMENDADOR', 'CONG': 'CÓNEGO', 'PRESID': 'PRESIDENTE', 'SARG': 'SARGENTO', 'ALF': 'ALFERES', 'MAJ': 'MAJOR', 'MONS': 'MONSENHOR', 'EMB': 'EMBAIXADOR', 'STA': 'SANTA', 'STO': 'SANTO', 'NSA': 'NOSSA', 'SRA': 'SENHORA', 'SR': 'SENHOR', 'QTA': 'QUINTA', 'BR': 'BAIRRO', 'URB': 'URBANIZAÇÃO'}[word], word) END), ' ') END AS pt_street
  FROM unlettered
), mexican AS (
  SELECT *, CASE WHEN country = 'MX'
    THEN str_split(regexp_replace(regexp_replace(regexp_replace(regexp_replace(trim(street), '^(OTRO|SIN REFERENCIA) ', '', 'i'), '^(\S+ \p{L}{1,4}\.)(\p{L}{2})', '\1 \2'), '(\d DE )FEB\.?( |$)', '\1FEBRERO\2', 'i'), '\s+', ' ', 'g'), ' ') END AS mx
  FROM in_words
), mexican_type AS (
  SELECT *, CASE WHEN len(mx) > 2 THEN coalesce(MAP {'C.': 'CALLE', 'AV': 'AVENIDA', 'AV.': 'AVENIDA', 'AVE': 'AVENIDA', 'AVE.': 'AVENIDA', 'BLVD': 'BOULEVARD', 'BLVD.': 'BOULEVARD', 'CALZ': 'CALZADA', 'CALZ.': 'CALZADA',
      'CARR': 'CARRETERA', 'CARR.': 'CARRETERA', 'CDA': 'CERRADA', 'CDA.': 'CERRADA', 'CJON': 'CALLEJÓN', 'CJON.': 'CALLEJÓN', 'CTO': 'CIRCUITO', 'CTO.': 'CIRCUITO', 'PRIV': 'PRIVADA', 'PRIV.': 'PRIVADA', 'PROL': 'PROLONGACIÓN', 'PROL.': 'PROLONGACIÓN'}[upper(mx[2])], mx[2]) END AS mx_type
  FROM mexican
), mexican_once AS (
  SELECT *, CASE WHEN strip_accents(upper(mx_type)) = strip_accents(upper(mx[1])) THEN list_concat(mx[1:1], mx[3:]) ELSE mx END AS mx_words FROM mexican_type
), mexican_name AS (
  SELECT *, array_to_string(mx_words, ' ') AS mx_register,
    CASE WHEN len(mx_words) = len(mx) AND upper(mx[1]) = 'CALLE' AND list_contains(['AVENIDA', 'BOULEVARD', 'BULEVAR', 'CALZADA', 'CALLEJON', 'PRIVADA', 'CERRADA', 'PROLONGACION', 'ANDADOR', 'CIRCUITO', 'RETORNO', 'PASEO', 'CAMINO',
        'CARRETERA', 'LIBRAMIENTO', 'DIAGONAL', 'EJE', 'PASAJE', 'VEREDA', 'BRECHA', 'PERIFERICO', 'VIADUCTO', 'CORREDOR', 'AUTOPISTA'], strip_accents(upper(mx_type)))
      THEN array_to_string(list_concat([mx_type], mx[3:]), ' ') END AS mx_street,
    trim(regexp_replace(coalesce(nullif(regexp_extract(array_to_string(mx_words, ' '), '\p{L}.*[\p{L}\d.] ?\((?:ANTES |HOY )?([^()]+)\)$', 1), ''), regexp_extract(array_to_string(mx_words, ' '), '^[^,()]*\p{L}[^,()]*, ?([^,()]+)$', 1)), '^ ?C\. ', 'CALLE ')) AS mx_second
  FROM mexican_once
)
SELECT
  coalesce(
    list_filter(sources, lambda s: s.property IS NULL OR s.property = '')[1].dataset,
    sources[1].dataset
  ) AS source_key,
  id AS source_id,
  country,
  CASE WHEN country = 'GL' THEN nullif(trim(address_levels[2].value), '')
    WHEN country = 'CA' AND ca_no_town THEN trim(address_levels[2].value)
    WHEN len(address_levels) >= 2 OR country IN ('US', 'CA', 'DE') THEN nullif(trim(address_levels[1].value), '') END AS region,
  CASE WHEN len(address_levels) >= 3 THEN nullif(trim(address_levels[2].value), '') END AS district,
  CASE WHEN misread.town <> '' THEN misread.town
    WHEN country = 'GL' THEN nullif(trim(address_levels[1].value), '')
    WHEN country = 'CA' AND ca_no_town THEN NULL
    -- New Brunswick's `Dsl de Drummond` is the land around Drummond, and `Harvey York Co` one of two Harveys (#331).
    WHEN country = 'CA' AND address_levels[1].value = 'NB' THEN nullif(regexp_replace(regexp_replace(trim(address_levels[len(address_levels)].value), '^DSL (?:de |d'')', '', 'i'), '(.) (?:York|Kings|Queens|Carleton|Charlotte|Sunbury|Westmorland|Northumb|Northumberland|Gloucester|Restigouche|Albert|Kent|Victoria|Madawaska|Saint John) Co(?:unty)?$', '\1', 'i'), '')
    WHEN country = 'EE' THEN nullif(trim(split_part(address_levels[len(address_levels)].value, ',', 1)), '')
    -- Serbia's cadastre cuts a town in parts: `KRAGUJEVAC III`, `PIROT-GRAD` and `PIROT-VAN VAROŠ`, `NIŠ "BUBANJ"`. `TOPOLA (SELO)` is a village of its own (#361).
    WHEN country = 'RS' THEN nullif(regexp_replace(regexp_replace(trim(address_levels[len(address_levels)].value), '^(PROKUPLJE|ALEKSINAC) (?:VAN )?(?:GRAD|VAROŠ)$', '\1', 'i'), '(\p{L})(?: \((?:VAN )?(?:GRAD|VAROŠ|VAROŠICA)\)| ?-(?:VAN )?(?:GRAD|VAROŠ|VAROŠICA)| "[^"]+"| (?:[IVX]+|1))$', '\1', 'i'), '')
    WHEN len(address_levels) >= 2 OR country NOT IN ('US', 'CA', 'DE') THEN nullif(trim(address_levels[len(address_levels)].value), '') END AS locality,
  CASE WHEN country = 'BE' AND nullif(trim(postal_city), '') IS NULL AND address_levels[len(address_levels)].value = 'Charleroi'
    THEN CASE regexp_extract(trim(street), ' \(([A-Z]{2})\)$', 1)
      WHEN 'CH' THEN 'Charleroi' WHEN 'ML' THEN 'Marcinelle' WHEN 'CT' THEN 'Couillet' WHEN 'DY' THEN 'Dampremy' WHEN 'MP' THEN 'Marchienne-au-Pont'
      WHEN 'MS' THEN 'Monceau-sur-Sambre' WHEN 'MM' THEN 'Mont-sur-Marchienne' WHEN 'JT' THEN 'Jumet' WHEN 'GS' THEN 'Gosselies' WHEN 'LT' THEN 'Lodelinsart'
      WHEN 'RT' THEN 'Ransart' WHEN 'RX' THEN 'Roux' WHEN 'GY' THEN 'Gilly' WHEN 'MT' THEN 'Montignies-sur-Sambre' END
    WHEN village.part <> '' AND NOT regexp_matches(village.part, '^(rue|voie|route|chemin|allée|impasse|place|avenue|résidence|lotissement|hameau)\b', 'i') THEN village.part
    ELSE nullif(trim(postal_city), '') END AS postal_city,
  -- Finland's register writes `00000` where it knows no postcode.
  -- American registers write `7510432`, `34461-`, `-7` and `TEXAS`, and Mexico's `ND`: five digits, and a ZIP code's four more (#407).
  nullif(regexp_replace(CASE WHEN country IN ('US', 'MX') THEN regexp_extract(trim(postcode), '^\d{5}(-\d{4}$)?') ELSE trim(postcode) END, '^0+$', ''), '') AS postcode,
  CASE WHEN country = 'EE' THEN coalesce(nullif(trim(street), ''), ee_road, nullif(trim(split_part(address_levels[len(address_levels)].value, ',', 2)), ''))
    WHEN country = 'CZ' AND nullif(trim(street), '') IS NULL
    THEN CASE WHEN lower(trim(postal_city)) <> lower(trim(address_levels[len(address_levels)].value)) THEN nullif(trim(postal_city), '') END
    WHEN country = 'ES' THEN nullif(regexp_replace(es_street, ' *; *(\p{L}.*)$', ' (\1)'), '')
    WHEN country = 'IT' THEN nullif(regexp_replace(coalesce(nullif(it_street, ''), trim(street)), '\b(?:PROVINCIALE (PROVINCIALE)|VECCHIA (VECCHIA)|PRIVATA (PRIVATA)|COMUNALE (COMUNALE)|STATALE (STATALE)|NAZIONALE (NAZIONALE))\b', '\1\2\3\4\5\6'), '')
    WHEN country = 'DE' AND address_levels[len(address_levels)].value = 'Köln' AND NOT regexp_matches(trim(street), '\b(der|den|dem|im|am|zur|zum|in|an|auf|vor|bei) \S+$', 'i')
    THEN nullif(regexp_replace(trim(street), '^(.*\S) \p{Lu}\p{Ll}$', '\1'), '')
    WHEN country = 'DE' THEN nullif(regexp_replace(trim(street), '^(.*[^\s-]) *-\p{Lu}\p{Ll}-$', '\1'), '')
    WHEN country = 'US' THEN nullif(array_to_string(us_words, ' '), '')
    WHEN country = 'BE' THEN nullif(regexp_replace(trim(street), ' ?\([A-Z]{2,3}\)$', ''), '')
    WHEN country = 'MX' THEN nullif(regexp_replace(regexp_replace(coalesce(mx_street, mx_register), '(\p{L})\(', '\1 ('), '(\p{Lu}{2})0(\p{Lu}| |$)', '\1O\2', 'g'), '')
    WHEN country = 'CA' AND regexp_matches(trim(street), '^\D*\p{L} \d+[A-Za-z]? (RD|LINE|HWY)( [NSEW]{1,2})?$')
      AND NOT regexp_matches(trim(street), '\b(No|Number|Line|Road|Rd|Street|St|Route|Rte|Highway|Hwy|Old|Trunk|Rang|Firelane|Fire) \d+[A-Z]? [A-Z]+( [NSEW]{1,2})?$', 'i')
    THEN regexp_replace(replace(replace(replace(trim(street), ' RD', ' Road'), ' LINE', ' Line'), ' HWY', ' Highway'), '^(\D*\p{L}) (\d+[A-Za-z]?) (Road|Line|Highway)( [NSEW]{1,2})?$', '\1 \3 \2\4')
    WHEN country = 'CA' AND NOT regexp_matches(tail.name, '^\d') AND (tail.type IN ('RUE', 'CH', 'BOUL', 'RLE', 'CROIS', 'MONTÉE')
      OR address_levels[1].value IN ('NB', 'NS') AND tail.type = 'ALLÉE' OR address_levels[1].value = 'NB' AND tail.type IN ('AV', 'PROM'))
    THEN MAP {'RUE': 'rue', 'CH': 'ch.', 'BOUL': 'boul.', 'RLE': 'ruelle', 'CROIS': 'croissant', 'MONTÉE': 'montée', 'ALLÉE': 'allée', 'AV': 'av.', 'PROM': 'promenade'}[tail.type] || ' ' || tail.name || tail.side
    -- `Range Road 242.3 RD`, `Mackenzie Hwy 20 HWY`: the type once more.
    WHEN country = 'CA' AND regexp_matches(trim(street), '\b(Range|Township) (Road|Rd) \d[\d.]*[A-Za-z]? RD( [NSEW]{1,2})?$| (Hwy|Highway) \d+[A-Za-z]? HWY( [NSEW]{1,2})?$')
    THEN regexp_replace(trim(street), ' (RD|HWY)( [NSEW]{1,2})?$', '\2')
    WHEN last_word IS NOT NULL THEN tail.name || ' ' || last_word || tail.side
    WHEN country = 'RS' THEN nullif(regexp_replace(trim(street), '^(\d+)\.(\p{L}{3})', '\1. \2'), '')
    WHEN country = 'CA' THEN nullif(regexp_replace(regexp_replace(trim(street),
      '^((?:old|crowsnest|provincial trunk|\d{4,}) )?(\d+[a-z]?(?:\+\d+[a-z]?)?) (?:hwy|highway)( [nsew])?$', '\1Highway \2\3', 'i'),
      '^(\d+[a-z]?) (?:rte|route)( [nsew])?$', 'Route \1\2', 'i'), '')
    ELSE nullif(trim(coalesce(pt_street, street)), '') END AS street,
  CASE WHEN misread.house <> '' THEN misread.house
    WHEN ee_road IS NOT NULL THEN NULL
    WHEN country = 'CZ' AND nullif(trim(unit), '') IS NOT NULL AND nullif(trim(number), '') IS NOT NULL
    THEN trim(number) || '/' || trim(unit)
    -- One building with the numbers of two or more: `98 100` (19,000 rows), which most rows write `98-100`.
    WHEN country = 'PT' AND regexp_matches(trim(number), '^\d{1,4} \d{1,4}$')
      AND split_part(trim(number), ' ', 2)::INTEGER - split_part(trim(number), ' ', 1)::INTEGER BETWEEN 1 AND 20
    THEN split_part(trim(number), ' ', 1)::INTEGER || '-' || split_part(trim(number), ' ', 2)::INTEGER
    WHEN country = 'PT' THEN CASE WHEN trim(number) NOT IN ('S N', 'SN', 'S/N') THEN nullif(regexp_replace(coalesce(nullif(pair.house, ''), trim(number)), '^(?:(?:[Nn][ºo°.]*|NUM|CCI|CP) ?)?0*(\d)', '\1'), '') END
    -- `01` is 1 and `00` none.
    WHEN country = 'ES' AND trim(number) LIKE '0%' THEN nullif(regexp_replace(trim(number), '^0+', ''), '')
    WHEN country = 'FR' AND pair.house <> '' THEN pair.house
    WHEN country = 'DE' AND regexp_matches(trim(number), '^\d{8}$') THEN NULL
    WHEN country = 'AT' AND regexp_matches(trim(number), '^(GNR|Parz|Stg|Obj|bei|neben|vor|geg)\b') THEN NULL
    -- The street once more, or its number: `COCOA DR` on Cocoa Drive (33,000 rows), `1ST` on 1st Street.
    WHEN country = 'US' AND (regexp_matches(trim(number), '^\d*(1ST|2ND|3RD|\dTH)$', 'i')
      OR (regexp_matches(trim(number), '^\D+ \D+$') AND lower(split_part(trim(number), ' ', 1)) = lower(split_part(trim(street), ' ', 1)))) THEN NULL
    WHEN country = 'US' THEN nullif(regexp_replace(regexp_replace(trim(regexp_replace(coalesce(nullif(pair.house, ''), number), ' ?<null>', '', 'gi')),
      '^\((\d+)\)$', '\1'), '^0+([1-9]|$)', '\1'), '')
    WHEN country = 'MX' AND regexp_matches(trim(number), '^SN ?[,-] ?(MZA? ?\w+ )?LOTE ?\d+[A-Z]?$')
    THEN regexp_replace(regexp_extract(trim(number), '((?:MZA? ?\w+ )?LOTE ?\d+[A-Z]?)$', 1), 'LOTE(\d)', 'LOTE \1')
    WHEN country = 'MX' AND regexp_matches(trim(number), '^\W*(SN ?[,-].*|SIN (VALOR|NUMERO|SN).*|SN ?VALOR|SN ?LOTE.*|\* ?SN|S N|LOTE BALDIO|EN CONSTRUCCION)$') THEN 'SN'
    WHEN country = 'MX' THEN nullif(regexp_replace(regexp_replace(regexp_replace(coalesce(nullif(pair.house, ''), trim(number)),
      '^(\d+[A-Z]*) ?\(\d+[A-Z]*\)$', '\1'), '^(\d+) ?\(([A-Z])\)$', '\1\2'), '^0+([1-9])', '\1'), '')
    WHEN country = 'CA' THEN nullif(regexp_replace(trim(coalesce(nullif(pair.house, ''), number)), '^(\d+)\.0( |$)', '\1\2'), '')
    WHEN country = 'BE' THEN nullif(trim(coalesce(nullif(pair.house, ''), number)), '') ELSE nullif(trim(number), '') END AS number,
  CASE WHEN country = 'GL' OR (country = 'CZ' AND nullif(trim(number), '') IS NOT NULL) THEN NULL
    WHEN country = 'US' THEN coalesce(nullif(trim(unit), ''), nullif(trim(flat.unit), ''), CASE WHEN pair.unit <> pair.house THEN nullif(regexp_replace(pair.unit, '^0+$', ''), '') END)
    WHEN country IN ('CA', 'BE', 'MX', 'FR', 'PT') THEN nullif(concat_ws(' ', nullif(CASE country WHEN 'FR' THEN regexp_replace(pair.unit, '^(\p{L}+)(\d)', '\1 \2') WHEN 'PT' THEN regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(pair.unit, '^(\p{L}+) ?0*(\d)', '\1 \2'), '^BLOCO ', 'BL '), '^ENTRADA ', 'ENT '), '^EDIFICIO ', 'ED '), '^LOJA ', 'LJ ') ELSE pair.unit END, ''), nullif(trim(unit), '')), '')
    ELSE nullif(trim(unit), '') END AS unit,
  CAST(bbox.ymin AS DOUBLE) AS lat,
  CAST(bbox.xmin AS DOUBLE) AS lon,
  'unknown' AS placement,
  false AS retired,
  -- Overture writes a bilingual street as one name (`Rue Neuve - Nieuwstraat`), split at clustering.
  CASE WHEN ca_route.route <> '' THEN 'Route ' || upper(ca_route.route) WHEN mx_second <> '' AND NOT regexp_matches(mx_second, '^\p{L}$|\b(EJE|KM|TRAMO|SECCI[OÓ]N|ETAPA|LADO|SENTIDO|CICLOPISTA|CONTINUIDAD)$|^(NORTE|SUR|ORIENTE|PONIENTE|ESTE|OESTE)$', 'i')
      -- One word or a number takes the street's own type; the axes of Mexico City go by the plain name.
      THEN CASE WHEN contains(mx_second, ' ') OR upper(mx[1]) = 'EJE' THEN mx_second ELSE mx[1] || ' ' || mx_second END
    WHEN mx_street IS NOT NULL THEN mx_register WHEN es_other <> '' THEN es_other WHEN es.code <> '' AND es.code || ' ' || es_name <> es_street THEN es.code || ' ' || es_name END AS street_alt
FROM mexican_name
