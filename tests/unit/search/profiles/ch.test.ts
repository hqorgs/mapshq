import { profileTable } from './table'

profileTable('CH', {
  streets: [
    ['Bahnhofstrasse', 'bahnhof str'],
    ['Rue du Rhône', 'rue du rhone'],
    ['Via Nassa', 'via nassa'],
    ['Limmatquai', 'limmatquai'],
    ['Marktgasse', 'markt gasse'],
    ['Bundesplatz', 'bundes pl'],
    ['Avenue de la Gare', 'ave de la gare'],
    ['Spitalgasse', 'spital gasse'],
    ['Seefeldstrasse', 'seefeld str'],
    ['Piazza della Riforma', 'pl della riforma'],
    ['Rue de Lausanne', 'rue de lausanne'],
    ['Kramgasse', 'kram gasse'],
    ['Viale Stefano Franscini', 'viale stefano franscini'],
    ['Bahnhofplatz', 'bahnhof pl'],
    ['Chemin des Crêts', 'ch des crets'],
  ],
  queries: [
    ['bahnhofstr', 'bahnhof str'],
    ['p.zza della riforma', 'pl della riforma'],
    ['av de la gare', 'ave de la gare'],
  ],
  postcodes: [
    ['8001', '8001'],
    ['1204', '1204'],
    ['3011', '3011'],
    ['6900', '6900'],
    ['CH-8001', '8001'],
  ],
  notPostcodes: [
    '0800',
    '80010',
  ],
  partialPostcodes: [
    '80',
  ],
  formats: [
    [{ number: '1', street: 'Bahnhofstrasse', city: 'Zürich', postcode: '8001' }, 'Bahnhofstrasse 1, 8001 Zürich'],
  ],
})
