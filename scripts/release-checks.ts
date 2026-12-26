// Checks of the issues that wait for a full data build, against any MapsHQ API.
//   BASE=http://localhost:3008 KEY_FILE=/path/to/key bun scripts/release-checks.ts [--json out.json]
// KEY_FILE holds a key of that server, or MAPSHQ_KEY is one. Reads only; a request every PAUSE ms (default 350).
// Against production run it as a workflow, which has an internal key. Never use
// the home page's demo key: its visitors share one monthly allowance (#359).
//   gh workflow run load.yml -f checks=true
//   gh workflow run load.yml -f queries='mx:reforma 222|:paris'
//   gh workflow run load.yml -f queries='us@41.88,-87.63:main s|us/address:high st'
// QUERIES asks only those searches, each "country:text" with an optional point
// (`@lat,lng`) and types (`/address`), and shows the answers and the API's time.
import { readFileSync, writeFileSync } from 'node:fs'

const BASE = process.env.BASE ?? 'https://api.mapshq.org'
const KEY = (process.env.KEY_FILE ? readFileSync(process.env.KEY_FILE, 'utf8') : process.env.MAPSHQ_KEY ?? '').trim()
const QUERIES = (process.env.QUERIES ?? '').split('|').map(query => query.trim()).filter(Boolean)
const PAUSE = Number(process.env.PAUSE ?? 350)
/** A publishable key answers a site it is meant for; a secret key is refused from any. */
const ORIGIN: Record<string, string> = KEY.startsWith('mapshq_sk_') ? {} : { Origin: 'https://mapshq.org' }

/** issue, query, countries, what must match, among the first n (default 1), types. */
type Check = [number, string, string, RegExp, number?, string?]
const checks: Check[] = [
  [236, 'elm st st charles MO', 'us', /^(?!.*Unincorporated).*Elm St.*(Saint|St\.?) Charles/],
  [236, 'main street queens ny', 'us', /^Main Street, (?!Unincorporated)/, 3],
  [236, 'oak street kansas city MO', 'us', /^(?!.*OAK).*Oak Street, Kansas City/],
  [239, '350 Fifth Ave New York', '', /^350 (5|5th|Fifth) Ave.*New York/i],
  [239, '350 5th Ave, New York, NY 10118', '', /^350 (5|5th|Fifth) Ave.*New York/i],
  [239, '11 Wall Street New York', '', /^11 Wall St.*New York/i],
  [241, 'vodičkova 17 praha', 'cz', /^Vodičkova 736\/17/],
  [241, 'vodičkova 736/17 praha', 'cz', /^Vodičkova 736\/17/],
  [241, 'obchodná 20 bratislava', 'sk', /^Obchodná 503\/20/],
  [241, 'obchodná 503 bratislava', 'sk', /^Obchodná 503\/20/],
  [242, 'makedonska 30 beograd', 'rs', /Makedonska 30\b.*(Beograd|Belgrade|Stari Grad)/i],
  [243, 'knez mihailova 30 beograd', 'rs', /Kneza Mihaila 30\b/i],
  [243, 'knez miloseva 20 beograd', 'rs', /Kneza Miloša 20\b/i],
  [245, 'attartu 5 nuuk', 'gl', /^Attartu 5, 3905 Nuuk/],
  [246, 'pikk 5 tallinn', 'ee', /^Pikk tänav 5, (\d{5} )?Tallinn$/],
  [246, 'riia 2 tartu', 'ee', /^Riia tänav 2, (\d{5} )?Tartu$/],
  [246, 'gedimino 9 vilnius', 'lt', /^Gedimino pr\. 9, LT-01103 Vilnius$/],
  [248, 'london', '', /^London, England/],
  [248, 'berlin', '', /^Berlin\b(?!.*Highway)/],
  [248, 'new york', '', /^New York( City)?(, New York|$)/],
  [248, 'madrid', '', /^Madrid(, (Madrid|Community|Comunidad)|$)/],
  [248, 'stockholm', '', /^Stockholm(, Stockholm|$)/],
  [248, 'paris', '', /^Paris(, Île|$)/],
  [248, 'münchen', 'de', /^(München|Munich)\b/],
  [248, 'cologne', 'de', /^(Köln|Cologne)\b/],
  [250, 'c/ mayor 10 madrid', 'es', /^Calle Mayor 10, .*Madrid/],
  [250, 'passeig de gracia 43 barcelona', 'es', /Gr[aà]cia 43, .*Barcelona/i],
  [250, 'ul. florianska 10 krakow', 'pl', /Floriańska 10, .*Kraków/],
  [250, 'sherbrooke ouest montreal', 'ca', /^Rue Sherbrooke O\b.*Montr[ée]al(?!-)/i],
  [250, 'sherbrooke ouest montreal', '', /^Rue Sherbrooke O\b.*Montr[ée]al(?!-)/i],
  [250, 'sherbrooke est montreal', '', /^Rue Sherbrooke E\b.*Montr[ée]al(?!-)/i],
  [252, 'bd st germain 100 paris', 'fr', /^100 Boulevard Saint-Germain, 75005 Paris$/],
  [252, 'la canebiere 10 marseille', 'fr', /10 .*Canebi[eè]re, 13001 Marseille$/i],
  [252, 'unter den linden 77 berlin', 'de', /^Unter den Linden 77, 10117 Berlin$/],
  [252, 'c.so buenos aires 10 milano', 'it', /^Corso Buenos Aires 10, Milano, Lombardia/],
  [252, 'unter den linden', 'de', /Berlin$/],
  [252, 'rue de rivoli', 'fr', /Paris$/],
  [254, 'carrer de mallorca 401 barcelona', 'es', /Mallorca 401, .*Barcelona/i],
  [255, 'via portici 12 bolzano', 'it', /Portici 12, .*(Bolzano|Bozen)/],
  [255, 'rue paix paris', 'fr', /^Rue de la Paix, 75002 Paris/],
  [255, 'rue de la paix 5 bis paris', 'fr', /^5 ?bis Rue de la Paix, 75002 Paris/],
  [255, 'rue republique lyon', 'fr', /^Rue de la R[ée]publique, 6900\d Lyon/],
  [255, 'laan meerdervoort 100 den haag', 'nl', /^Laan van Meerdervoort 100\b.*(Den Haag|'s-Gravenhage)/],
  [257, 'nieuwstraat 10 brussel', 'be', /(Rue Neuve|Nieuwstraat).*(Brussel|Bruxelles)/],
  [257, 'wetstraat 16 brussel', 'be', /(Rue de la Loi|Wetstraat).*(Brussel|Bruxelles)/],
  [257, 'elsensesteenweg 20 elsene', 'be', /(Chauss[ée]e d.Ixelles|Elsensesteenweg).*(Ixelles|Elsene)/i],
  [257, 'mannerheimvägen 10 helsingfors', 'fi', /(Mannerheimintie|Mannerheimvägen) 10/],
  [257, 'laubengasse 10 bozen', 'it', /(Portici|Laubengasse|Lauben) 10.*(Bolzano|Bozen)/],
  [261, 'ulica 53 2 korčula', 'hr', /Ulica 53 2, .*Korčula/],
  [268, 'oxford street london', 'gb', /^Oxford Street, .*W1/],
  [269, 'marienplatz 1 münchen', 'de', /^(Marienplatz 1, .*)?(München|Munich)\b/],
  [269, 'maximilianstrasse münchen', 'de', /^(Maximilianstraße, .*)?(München|Munich)\b/],
  [270, 'fremont street las vegas', 'us', /Fremont St.*Las Vegas, NV/i],
  [270, 'woodward ave detroit', 'us', /Woodward Ave.*Detroit, MI/i],
  [270, 'capitol street jackson ms', 'us', /Capitol St.*Jackson, MS/i],
  [270, 'elm street manchester nh', 'us', /Elm St.*Manchester, NH/i],
  [270, 'kalakaua ave honolulu', 'us', /Kal[aā]kaua Ave.*Honolulu, HI/i],
  [273, 'via cavour 10 roma', 'it', /Cavour 10, (\d+ )?Roma\b/],
  [273, 'via cavour 10 firenze', 'it', /Cavour 10, (\d+ )?Firenze\b/],
  [273, 'via garibaldi 5 genova', 'it', /Garibaldi.* 5, (\d+ )?Genova\b/],
  [273, 'via garibaldi 10 napoli', 'it', /Garibaldi.* 10, (\d+ )?Napoli\b/],
  [273, 'via mazzini 5 bologna', 'it', /Mazzini 5, (\d+ )?Bologna\b/],
  [273, 'via garibaldi 10 torino', 'it', /Garibaldi.* 10, (\d+ )?Torino\b/],
  [273, 'corso garibaldi 10 milano', 'it', /Garibaldi 10, (\d+ )?Milano\b/],
  [273, 'via verdi 5 milano', 'it', /Verdi.*, (\d+ )?Milano\b/],
  [290, '1600 pennsylvania ave washington', 'us', /^1600 Pennsylvania Avenue (Northwest|Southeast), Washington, DC/i],
  [290, 'pennsylvania ave washington', 'us', /, Washington, DC/i],
  [25, 'leopoldstraße 12 münchen', 'de', /^Leopoldstraße\b.*München/],
  [25, 'Leopoldstraße 12, 80802 München', 'de', /^Leopoldstraße\b.*München/],
  [25, 'karolinenstraße nürnberg', 'de', /^Karolinenstraße, .*Nürnberg/],
  [25, 'maximilianstraße augsburg', 'de', /^Maximilianstraße, .*Augsburg/],
  [29, 'αθήνα', 'gr', /^Athens, Attica/, 5, 'place'],
  [29, 'athina', 'gr', /^Athens, Attica/, 5, 'place'],
  [311, 'lombard avenue san fran', 'us', /^Lombard St(reet)?, San Francisco/i],
  [291, 'rafína att', 'gr', /^Rafína, Attica/],
  [291, 'kardítsa thes', 'gr', /^Kardítsa, Thessaly/],
  [291, 'pérama epi', 'gr', /^Pérama, Epirus/],
  [291, 'ágioi theódoroi pelopo', 'gr', /Peloponnese$/],
  [292, 'chemin du stade 4.1 lausanne', 'ch', /^Chemin du Stade 4\.1, 1007/],
  [292, 'Enkura iela 2 k-1, Rīga', 'lv', /^Enkura iela 2 k-1, Rīga/],
  [292, 'enkura iela 2 k1 riga', 'lv', /^Enkura iela 2 k-1, Rīga/],
  [292, 'calle inazares s/n molina de segura', 'es', /^Calle Inazares s\/n, 30500/],
  [293, 'laeva küla tohvri', 'ee', /^Tohvri, (\d{5} )?Laeva küla/],
  [293, 'Tohvri, Laeva küla', 'ee', /^Tohvri, (\d{5} )?Laeva küla/],
  [293, 'Stopiņu pag. Ezermalas', 'lv', /^Ezermalas, Stopiņu pag\./],
  [293, 'Vecstārasti, Amatnieki', 'lv', /^Vecstārasti, Amatnieki/],
  [293, 'Ülase väikekoht 5, Külitse alevik', 'ee', /^Ülase väikekoht 5, (\d{5} )?Külitse alevik/],
  [301, 'manchester xing', 'us', /^Manchester Crossing/i],
  [301, 'regency rdg', 'us', /^Regency Ridge/i],
  [301, 'regency ridge', 'us', /^Regency Ridge/i],
  [301, 'caddis bnd', 'us', /^Caddis Bend/i],
  [301, 'kennedy hts madison', 'us', /^Kennedy Heights.*Madison/i],
  [302, 'unnamed road', 'us', /^(?!Unnamed Road)/i],
  [302, 'calle ninguno 5 delicias', 'mx', /^(?!.*Ninguno)/],
  [300, 'brickell plaza miami', 'us', /^Brickell (Plz|Plaza), Miami/i],
  [300, 'wright plz omaha', 'us', /^Wright Plaza, Omaha/],
  [299, 'avenida tulum cancún', 'mx', /^Avenida Tulum.*Cancún/],
  [299, 'avenida 27 de febrero villahermosa', 'mx', /^Avenida 27 de Febrero.*Villahermosa/],
  [299, 'quinta avenida playa del carmen', 'mx', /Playa del Carmen, Quintana Roo$/],
  [298, 'calle 60 mérida', 'mx', /^Calle 60, .*Mérida/],
  [294, 'calle andador 105-a mz 5 lt 9 iztacalco', 'mx', /MZ 5 LOTE 9/],
  [294, 'Blumenweg 2 - 8, 8073 Feldkirchen', 'at', /^Blumenweg 2 ?- ?8, 8073/],
  [294, 'r nogueiras 11 braga', 'pt', /^R(ua)? Nogueiras 11, 4715-064 Braga/],
  [285, 'marszałkowska war', 'pl', /Warszawa/, 5],
  [285, 'rue de la république mar', 'fr', /Marseille/, 5],
  [285, 'mar', 'fr', /^Marseille/, 5, 'place'],
  [287, 'marszałkowska', 'pl', /Warszawa/],
  [287, 'długa', 'pl', /Warszawa/, 10],
  [287, 'długa', 'pl', /Wrocław/, 10],
  [288, '80331 münchen', 'de', /^(München|Munich)\b/],
  [288, '1051 budapest', 'hu', /^Budapest\b/],
  [288, '111 20 stockholm', 'se', /^Stockholm\b/],
  [308, '81 A Broad St, Sussex, E4E 2J7', 'ca', /^81 ?A Broad St.*Sussex/i],
  [308, '12 B rue pasteur dijon', 'fr', /^12b Rue Pasteur, 21000 Dijon/i],
  [308, '100 B Street San Diego', 'us', /\bB St(reet)?, San Diego/i],
  [309, 'avenue bertie albrecht paris', '', /^Avenue Bertie Albrecht, 75008 Paris/i],
  [309, '5 avenue bertie albrecht paris 8e arrondissement', '', /^5 Avenue Bertie Albrecht, 75008 Paris/i],
  [309, '7 harju tänav tallinn', 'ee', /^Harju tänav 7\b/i],
  [309, 'vaduz vaduz', 'li', /^Vaduz, Vaduz$/],
  [309, 'madrid madrid', 'es', /^Madrid, Madrid$/],
  [309, 'baden-baden', 'de', /^Baden-Baden, Baden-W/],
  [309, 'baden-baden', '', /^Baden-Baden, Baden-W/],
  [310, 'dornbirn', '', /^Dornbirn, Vorarlberg/],
  [310, 'amstetten', '', /^Amstetten, Lower Austria/],
  [310, 'wiener neustadt', '', /^Wiener Neustadt, Lower Austria/],
  [310, 'la chaux-de-fonds', '', /^La Chaux-de-Fonds, Neuch/, 2],
  [310, 'aarau', 'ch', /^Aarau, Aargau/],
  [310, 'uster', 'ch', /^Uster, Z/, 2],
  [310, 'lugano', 'ch', /^Lugano, Ticino/, 2],
  [310, 'thun', '', /^Thun, Bern/, 2],
  [310, 'annecy', '', /^Annecy, Auvergne/, 2],
  [310, 'narbonne', '', /^Narbonne, Occitan/, 2],
  [310, 'beaune', 'fr', /^Beaune, Bourgogne/, 2],
  [310, 'haapsalu', 'ee', /^Haapsalu, L/, 2],
  [310, 'medicine hat', '', /^Medicine Hat, Alberta/],
  [310, 'traverse city', '', /^Traverse City, Michigan/, 2],
  [311, 'lombard avenue san francisco', 'us', /^Lombard St(reet)?, San Francisco/i],
  [311, 'avenida bravo murillo madrid', 'es', /^Calle Bravo Murillo, .*Madrid/],
  [311, 'avenue de rivoli paris', 'fr', /^Rue de Rivoli, .*Paris/],
  [311, 'rue de clichy paris', 'fr', /^Rue de Clichy, .*Paris/],
  [311, 'avinguda joan miró palma', 'es', /Joan Mir[oó], .*Palma/i],
  [312, 'rothenburg', 'de', /^Rothenburg ob der Tauber[ ,]/, 2],
  [312, 'limburg', 'de', /^Limburg an der Lahn[ ,]/, 2],
  [312, 'kempten', 'de', /^Kempten[ ,]/, 2],
  [312, 'bad homburg', 'de', /^Bad Homburg[ ,]/, 2],
  [312, 'villefranche', 'fr', /^Villefranche-sur-Saône[ ,]/, 2],
  [312, 'chalons', 'fr', /^Châlons-en-Champagne[ ,]/, 2],
  [312, 'talavera', 'es', /^Talavera de la Reina[ ,]/, 2],
  [312, 'alcala', 'es', /^Alcalá de Henares[ ,]/, 2],
  [312, 'castellammare', 'it', /^Castellammare di Stabia[ ,]/, 2],
  [312, 'stratford', 'gb', /^Stratford[ ,]/, 2],
  [312, 'krems', 'at', /^Krems an der Donau[ ,]/, 2],
  [312, 'alphen', 'nl', /^Alphen aan den Rijn[ ,]/, 2],
  [307, 'carrer de manacor palma', 'es', /Manacor, .*Palma/],
  [307, 'calle miguel de unamuno zaragoza', 'es', /^Calle Miguel de Unamuno, .*Zaragoza/],
  [307, 'highway 6 nakusp', 'ca', /^Highway 6, .*Nakusp/i],
  [313, '75008 avenue des champs élysées 50', '', /^50 Avenue des Champs[- ][ÉE]lys[ée]es, 75008/i],
  [315, 'sherbrooke street west montreal', 'ca', /^rue Sherbrooke O, Montréal/],
  [315, 'saint catherine street west montreal', 'ca', /^rue Sainte-Catherine O, Montréal/],
  [315, 'crescent street montreal', 'ca', /^rue Crescent, Montréal/],
  [320, '231 uica czerniakowska warszawa', '', /^ulica Czerniakowska 231\b.*Warszawa/],
  [320, '54 ulic polna warszawa', '', /^ulica Polna 54\b.*Warszawa/],
  [320, '73 cale ramón i. aldana cuauhtémoc', '', /^Calle Ramón I\. Aldana 73\b/],
  [320, '41 via di mone tarpeo roma', '', /^Via di Monte Tarpeo 41, Roma/],
  [320, '2 via pontida mil', '', /^Via Pontida 2, Milano/, 5],
  [320, '16 rannamäe tee tall', '', /^Rannamäe tee 16\b/, 5],
  [324, 'harrison garden blvd toronto', 'ca', /^Harrison Garden Blvd, North York/i],
  [324, 'sheppard avenue east toronto', 'ca', /^Sheppard Ave E, (North York|Scarborough|Toronto)/i],
  [324, 'march road ottawa', 'ca', /^March Rd, Kanata/i],
  [324, 'portland street halifax', 'ca', /^Portland St, (Dartmouth|Halifax)/i],
  [342, '314-41105 Tantalus Road, Squamish V8B 0N3', 'ca', /^41105 Tantalus/i],
  [341, 'Hotel Sacher, Philharmonikerstraße 4, 1010 Wien', 'at', /^Philharmonikerstraße 4, 1010 Wien/i],
  [341, 'La Fauna, Erlenmattstrasse 93, 4058 Basel', 'ch', /^Erlenmattstrasse 93, 4058 Basel/i],
  [341, 'Museum Ludwig, Heinrich-Böll-Platz, 50667 Köln', 'de', /^Heinrich-Böll-Platz, .*Köln/i],
  [340, 'Hoverheide 6, 2540 Hove', 'be', /^Hoverheide 6, 2540 Hove/i],
  [340, 'Holstebrovej 81, 8800 Viborg', 'dk', /^Holstebrovej 81, 8800 Viborg/i],
  [340, '26 Kurzes Hirschfeld, 7100 Neusiedl am See', 'at', /^Kurzes Hirschfeld 26, 7100/i],
  [339, 'Pramonės g. 6, 78148 Šiauliai', 'lt', /^Pramonės g\. 6, LT-78148/i],
  [367, 'Štefánikova 16, 066 01 Humenné', '', /^Štefánikova 16, 066 01 Humenné/i],
  [367, 'Hlavná 951/21, 924 01 Galanta', '', /^Hlavná 951\/21, 924 01 Galanta/i],
  [367, 'Tyršova 523, 798 41 Kostelec na Hané', '', /^Tyršova 523, 798 41 Kostelec na Hané/i],
  [367, 'Komenského 376, 671 68 Šanov', '', /^Komenského 376, 671 68 Šanov/i],
  [367, 'Mikołaja Kopernika 2, 86-100 Świecie', '', /Kopernika 2, 86-100 Świecie/i],
  [367, 'Kechnec 257, 044 58 Kechnec', '', /257, 044 58 Kechnec/i],
  [367, 'Kněždub 225, Kněždub, 696 64 Kněždub', '', /225, 696 64 Kněždub/i],
  [367, 'Bublava 716, 358 01 Bublava', '', /716, 358 01 Bublava/i],
  [367, 'Vrbnica 24, 072 16 Vrbnica', '', /24, 072 16 Vrbnica/i],
  [367, '3 Maja 11, 40-096 Katowice', '', /3 Maja 11, 40-096 Katowice/i],
  [367, '11 Listopada 42, Chorzów', '', /11 Listopada 42, .*Chorzów/i],
  [367, 'Av. Miguel Bombarda 119a, 2745-175 Sintra', '', /Miguel Bombarda 119\b.*Sintra/i],
  [367, '7 Tržaška cesta, 2000 Maribor', '', /^Tržaška cesta 7, 2000 Maribor/],
  [367, '4 Moskovska ulica, 1000 Ljubljana', '', /^Moskovska ulica 4, 1000 Ljubljana/],
  [367, '1 Lauteracher Straße, 6922 Wolfurt', '', /^Lauteracher Straße 1, 6922 Wolfurt/],
  [367, 'Vinkelvej 5, 5600 Korinth', '', /^Vinkelvej 5, 5600 /],
  [367, 'De Dreef 38, 2542 NJ Den Haag', '', /^De Dreef 38, 2542 NJ /],
  [367, '51 North Main Street, P36 YT78 Youghal', '', /^51 North Main Street, Youghal/],
  [367, 'Rīgas 4, LV-4201 Valmiera', '', /^Rīgas .*4, .*Valmiera/],
  [367, '1300 kaplara br 10, 31210 Пожега', '', /1300 Kaplara.* 10, .*Požega/i],
  [339, '17 Rue de la Gare, 7228 Walferdange', 'lu', /^17 Rue de la Gare, L-7228/i],
  [339, 'Skolegade 2A, 2500 København', 'dk', /^Skolegade 2A, 2500 Valby/i],
  [338, 'Hauptstraße 5, 3. OG, 10827 Berlin', 'de', /^Hauptstraße 5, 3\. OG, 10827/i],
  [338, '12 rue de Rivoli, 2e étage, 75004 Paris', 'fr', /^12 Rue de Rivoli\b.*75004 Paris/i],
  [338, 'Kalverstraat 5, 2e verdieping, Amsterdam', 'nl', /^Kalverstraat 5\b.*Amsterdam/i],
  [338, 'Marszałkowska 10, 2 piętro, Warszawa', 'pl', /Marszałkowska 10\b.*Warszawa/i],
  [338, '100 King St W, 2nd floor, Toronto', 'ca', /^100 King St W\b.*Toronto/i],
  [338, '350 5th Ave, 34th Floor, New York, NY 10118', 'us', /^350 5(th)? Ave.*New York, NY/i],
  [337, 'Jahnstraße 39 Bernau bei Berlin', 'de', /^Jahnstraße 39, 16321 Bernau/i],
  [337, '2 Gewerbering Frankenberg/Sachsen', 'de', /^Gewerbering 2, 09669 Frankenberg/i],
  [250, '4664 R. Saint-Denis, Montréal', 'ca', /^4664 rue Saint-Denis\b.*Montréal/i],
  [333, 'gr. bleichen 10 hamburg', '', /^Große Bleichen 10\b.*Hamburg/i],
  [346, 'Jono Dailidės g. 6, 68307 Marijampolė', 'lt', /Dailidės g\. 6\b.*Marijampol/i],
  [346, 'Piazza Giulio Cesare 16, 33050 Gonars', 'it', /Cesare 16\b.*Gonars/i],
  [346, 'Rudolf-Hans-Bartsch-Gasse 33, 8430 Leibnitz', 'at', /Bartsch-Gasse 33\b.*Leibnitz/i],
  [346, 'Monseigneur Nolenslaan 77, 5103 BL Dongen', 'nl', /Nolenslaan 77\b.*Dongen/i],
  [346, 'trg b. jelačića 5 zagreb', 'hr', /Jelačića 5\b.*Zagreb/i],
  [346, 'corso g. garibaldi 10 milano', 'it', /Garibaldi 10\b.*Milano/i],
  [346, 'Henryka Sienkiewicza 57, 15-002 Białystok', 'pl', /Sienkiewicza 57\b.*Białystok/i],
  [346, 'Janka Kráľa 727, 905 01 Senica', 'sk', /^J\. Kráľa 727\b.*Senica/i],
  [346, 'Hugona Kołłątaja 5, 76-200 Słupsk', 'pl', /Kołłątaja 5\b.*Słupsk/i],
  // Another spelling and a postcode the register lacks.
  [333, 'An d. Springlake 22, 59590 Geseke', 'de', /^An der Springlake 22/i],
  [333, '33 Rue des Quatre Vents, 29620 Lanmeur', 'fr', /^33 Rue des 4 Vents/i],
  [333, 'Sanct Bendtsgade 6 Ringsted', 'dk', /^Sct Bendtsgade 6/i],
  // Short words of Croatia and Serbia, in either form.
  [333, 'Šetalište Marka Marojice 24, Mlini', 'hr', /^Šet\. Marka Marojice 24/i],
  [333, 'Obala svetog Jurja 29, Vis', 'hr', /^Obala sv\. Jurja 29/i],
  [333, 'vojv. putnika kikinda', 'rs', /^Vojvode Putnika/i],
  // The municipality typed for the settlement, with the settlement's postcode.
  [339, 'Ulica svete Ane 11, 31207 Osijek', 'hr', /svete Ane 11, 31207/i],
  [339, 'Palit 230, 51280 Rab', 'hr', /^Palit 230, 51280/i],
  // A street the town does not have: the town, and in time.
  [262, 'spring hill rd boise', 'us', /^(Boise|.*, Boise)\b/i],
  [262, 'forest hill rd tacoma', 'us', /^(Tacoma|.*, Tacoma)\b/i],
  [351, 'Bajada de san juan nº36, 39012 Santander', 'es', /^Bajada San Juan 36\b.*Santander/i],
  [350, 'Hotel Parc Naziunal, Il Fuorn 560, 7530 Zernez', 'ch', /^Il Fuorn 560\b.*Zernez/i],
  [350, 'City syd, Østre Rosten 28-30, 7075 Trondheim', 'no', /^Østre Rosten (28|30)\b.*Trondheim/i],
  [350, 'Restaurace, Strojírenská 396, 591 01 Žďár nad Sázavou', 'cz', /^Strojírenská 396\b.*Žďár/i],
  [350, '4, Strojírenská 396, 591 01 Žďár nad Sázavou', 'cz', /^Strojírenská 396\b.*Žďár/i],
  [350, 'Kiosk, Grandagarður 35, 101 Reykjavík', 'is', /^Grandagarður 35\b.*Reykjavík/i],
  [350, 'Room 410, Kaļķu iela 1, Rīga', 'lv', /^Kaļķu iela 1\b.*Rīga/i],
  // Next data release: the county's own short type (`Mission Bl`) is indexed in its usual form too.
  [349, 'mission blvd fremont', 'us', /^Mission (Bl|Blvd|Boulevard), Fremont/i],
  [349, 'warm springs blvd fremont', 'us', /^Warm Springs (Bl|Blvd|Boulevard), Fremont/i],
  [349, 'wicks blvd san leandro', 'us', /^Wicks (Bl|Blvd|Boulevard), San Leandro/i],
  [345, 'Hafenstraße 5, 31582 Nienburg', 'de', /^Hafenstraße 5\b.*Nienburg/i],
  [345, 'Königstraße 1, 49124 Georgsmarienhütte', 'de', /^Königstraße 1\b.*Georgsmarienhütte/i],
  [345, 'Pylimo g. 58, 01337 Vilnius', 'lt', /^Pylimo g\. 58\b.*Viln/i],
  [345, 'ulica Graniczna 26, 40-019 Katowice', 'pl', /Graniczna 26\b.*Katowice/i],
  // Bavaria's streets are not in the data yet: the town is, and not Wangen im Allgäu.
  [337, 'Bahnhofstraße 5 Kempten im Allgäu', 'de', /Kempten/i],
  [337, 'Marktplatz 1 Weiden in der Oberpfalz', 'de', /Weiden/i],
  [335, 'Viale Santuario, 10, 26012 Castelleone', 'it', /^Viale Santuario 10, Castelleone/i],
  [335, 'Corso Buenos Aires, 10, 20124 Milano', 'it', /^Corso Buenos Aires 10, Milano/i],
  [335, 'Calle Mayor, 5, 28013 Madrid', 'es', /^Calle Mayor 5, .*Madrid/i],
  [335, 'Gedimino pr., 10, Vilnius', 'lt', /^Gedimino pr\. 10, .*Viln/i],
  [333, 'gl. kongevej 10 københavn', 'dk', /^Gammel Kongevej 10, /i],
  [333, 'ndr. frihavnsgade 10 københavn', 'dk', /^Nordre Frihavnsgade 10, /i],
  [333, 'kgs. nytorv 5 københavn', 'dk', /^Kongens Nytorv 5, /i],
  [333, 'sankt pauls gade 10 aarhus', 'dk', /^Skt\. Pauls Gade 10, .*Aarhus/i],
  [333, 'gr. bleichen 10 hamburg', 'de', /^Große Bleichen 10, .*Hamburg/i],
  [333, 'kl. reichenstr. 5 hamburg', 'de', /^Kleine Reichenstraße 5, .*Hamburg/i],
  [333, 'nz. voorburgwal 100 amsterdam', 'nl', /^Nieuwezijds Voorburgwal 100, .*Amsterdam/i],
  [333, 'nwe. herengracht 10 amsterdam', 'nl', /^Nieuwe Herengracht\b.*Amsterdam/i],
  [333, 'gt portland st london', 'gb', /^Great Portland Street, /i],
  [333, 'upr thames street london', 'gb', /^Upper Thames Street, /i],
  [333, 'av du gal leclerc paris', 'fr', /^Avenue du Général Leclerc, .*Paris/i],
  [333, 'via s. vitale 10 bologna', 'it', /^Via San Vitale 10, Bologna/i],
  [333, 'via f.lli bandiera 5 roma', 'it', /^Via Fratelli Bandiera 5, Roma/i],
  [333, 'bogstadvn. 10 oslo', 'no', /^Bogstadveien 10, .*Oslo/i],
  [332, 'krems donau', 'at', /^Krems an der Donau/i, 2],
  [332, 'frankfurt an der oder', 'de', /^Frankfurt \(Oder\)/i, 2],
  [332, 'frankfurt oder', 'de', /^Frankfurt \(Oder\)/i, 2],
  [332, 'villefranche saone', 'fr', /^Villefranche-sur-Saône/i, 2],
  [332, 'newcastle tyne', 'gb', /^Newcastle upon Tyne/i, 2],
  [332, 'stoke trent', 'gb', /^Stoke-on-Trent/i, 2],
  [332, 'neustadt weinstraße', 'de', /^Neustadt an der Weinstraße/i, 2],
  [330, 'berliner straße 10 frankfurt', 'de', /^Berliner Straße 10, .*Frankfurt am Main/i],
  [330, 'berliner straße 10 frankfurt hessen', 'de', /^Berliner Straße 10, .*Frankfurt am Main/i],
  [330, 'berliner straße 10 frankfurt oder', 'de', /^Berliner Straße 10, 152\d\d Frankfurt/i],
  [329, 'p.le loreto 5 milano', 'it', /^Piazzale Loreto 5, Milano/i],
  [329, 'p.tta nilo napoli', 'it', /^Piazzetta del Nilo, Napoli/i],
  [329, 'c.da san nicola melfi', 'it', /^Contrada San Nicola\b.*Melfi/i],
  [329, 'rbla prim 10 barcelona', 'es', /^Rambla Prim 10, .*Barcelona/i],
  [329, 'cta san vicente 4 madrid', 'es', /^Cuesta San Vicente 4, .*Madrid/i],
  [329, 'cda de la paz toluca', 'mx', /^Cerrada de la Paz, .*Toluca/i],
  [329, 'prol reforma 100 cuajimalpa', 'mx', /Prolongación .*Reforma.*Cuajimalpa/i],
  [329, 'cto interior cuauhtemoc', 'mx', /^Circuito Interior\b.*Cuauhtémoc/i],
  [329, 'prinsengr. 263 amsterdam', 'nl', /^Prinsengracht 263, .*Amsterdam/i],
  [360, '4717 state highway 35 s palacios', 'us', /^4717 State Highway 35, Palacios/i],
  [360, 'trg nikole šubića zrinskog 7 zagreb', 'hr', /^Trg Nikole Zrinskog 7, .*Zagreb/],
  [311, 'av. miguel angel de quevedo 4040', 'mx', /^Calle Miguel Angel de Quevedo 4040, .*Veracruz/],
  [311, '400 champlain street, dieppe', 'ca', /^400 .*Champlain.*Dieppe/i],
  [358, 'piccadilly', 'gb', /^Piccadilly/],
  [327, 'calle bailén s/n madrid', 'es', /^Calle Bailen\b.*Madrid/i],
  [326, 'mian street boston ma', 'us', /^Main Street, .*(Boston|Charlestown).*MA/i],
  [326, '350 pakr avenue new york', 'us', /^350 Park Ave.*New York/i],
  [326, 'kign street london', 'gb', /^King Street, .*London/i],
  [326, 'rue de la piax paris', 'fr', /^Rue de la Paix, 75002 Paris/i],
  [326, 'lkae shore drive chicago', 'us', /Lake Shore D.*Chicago/i],
  [326, 'via del cors roma', 'it', /^Via del Corso, Roma/i],
  [325, 'av. de los insurgentes sur 1602', '', /^Avenida Insurgentes Sur 1602, .*Ciudad de México/i],
  [325, 'rue de la rivoli paris', 'fr', /^Rue de Rivoli, .*Paris/i],
  [320, '1 roberta hira iela rīga', '', /^Roberta Hirša iela 1, Rīga/],
  [313, 'avenida da liberdade 10 lisboa', '', /Avenida (da )?Liberdade.*Lisboa/i],
]
/** issue, lat, lng, types, what must match in the first answer. */
const reverse: Array<[number, number, number, string, RegExp]> = [
  [240, 48.871944, 2.316133, 'address', /^8 Rue de Miromesnil/],
  [275, 51.5033, -0.1270, 'street', /Downing Street/],
  [275, 53.4808, -2.2426, 'street', /Manchester/],
]

/** What the API said its last answer took; a cached answer says nothing. */
let apiTime = ''
const ask = async (path: string, query: Record<string, string>): Promise<string[]> => {
  const url = new URL(path, BASE)
  for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v)
  const response = await fetch(url, { headers: { 'X-MapsHQ-Key': KEY, ...ORIGIN }, signal: AbortSignal.timeout(15_000) })
  const stages = [...(response.headers.get('server-timing') ?? '').matchAll(/(\w+);dur=([\d.]+)/g)].map(([, stage, ms]) => ({ stage, ms: Number(ms) }))
  const slow = stages.filter(({ ms }) => ms >= 5).map(({ stage, ms }) => `${stage} ${Math.round(ms)}`)
  apiTime = stages.length ? `${stages.reduce((sum, { ms }) => sum + ms, 0).toFixed(1)} ms${slow.length ? ` (${slow.join(', ')})` : ''}` : ''
  await Bun.sleep(PAUSE)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return ((await response.json()) as { results?: Array<{ text: string }> }).results?.map(r => r.text) ?? []
}

const rows: Array<{ issue: number, q: string, ok: boolean | null, got: string[] }> = []
const record = async (issue: number, q: string, n: number, expect: RegExp, run: () => Promise<string[]>): Promise<void> => {
  let got: string[] = []
  let ok: boolean | null = null
  try {
    got = await run()
    ok = got.slice(0, n).some(text => expect.test(text))
  }
  catch (error) { got = [String(error)] }
  rows.push({ issue, q, ok, got: got.slice(0, 3) })
  console.log(`${ok === null ? 'ERROR' : ok ? 'ok   ' : 'MISS '} #${issue} ${q.padEnd(36)} ${got.slice(0, 2).join(' || ').slice(0, 130)}`)
}
for (const query of QUERIES) {
  const at = query.indexOf(':')
  const [scope, q] = [query.slice(0, Math.max(0, at)), query.slice(at + 1).trim()]
  const [, countries = '', proximity = '', types = ''] = /^([a-z,]*)(?:@([-\d.,]+))?(?:\/([a-z,]+))?$/.exec(scope) ?? []
  const got = await ask('/v1/suggest', { q, countries, proximity, types, limit: '5' }).catch(error => [String(error)])
  console.log([`${q} [${scope}] ${apiTime}`, ...got.map(text => `    ${text}`)].join('\n'))
}
if (QUERIES.length) process.exit(0)
for (const [issue, q, countries, expect, n = 1, types = ''] of checks)
  await record(issue, q, n, expect, () => ask('/v1/suggest', { q, countries, types, limit: String(Math.max(5, n)) }))
for (const [issue, lat, lng, types, expect] of reverse)
  await record(issue, `reverse ${lat},${lng}`, 1, expect, () => ask('/v1/reverse', { lat: String(lat), lng: String(lng), types }))

console.log(`\n${rows.filter(r => r.ok).length} of ${rows.length} as expected, ${rows.filter(r => r.ok === null).length} not answered`)
const issues = [...new Set(rows.map(r => r.issue))]
console.log('Issues with every check met:', issues.filter(i => rows.every(r => r.issue !== i || r.ok)).join(' '))
const out = process.argv[process.argv.indexOf('--json') + 1]
if (process.argv.includes('--json') && out) writeFileSync(out, JSON.stringify(rows, null, 1))
