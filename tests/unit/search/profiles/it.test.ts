import { profileTable } from './table'

profileTable('IT', {
  streets: [
    ['Piazzale Loreto', 'piazzale loreto'],
    ['P.le Loreto', 'piazzale loreto'],
    ['Contrada San Nicola', 'contrada san nicola'],
    ['Via C. da Sesto', 'via c da sesto'],
    ['Via Roma', 'via roma'],
    ['Via del Corso', 'via del corso'],
    ['Piazza San Marco', 'pl san marco'],
    ['P.zza Navona', 'pl navona'],
    ['Viale Trastevere', 'viale trastevere'],
    ['V.le Monza', 'viale monza'],
    ['Corso Buenos Aires', 'corso buenos aires'],
    ['C.so Vittorio Emanuele II', 'corso vittorio emanuele ii'],
    ['Largo Argentina', 'largo argentina'],
    ['Vicolo del Cinque', 'vicolo del cinque'],
    ['Via dell\'Università', 'via dell universita'],
    ['Strada Nuova', 'str nuova'],
    ['Laubengasse', 'lauben gasse'],
    ['Piazza Walther', 'pl walther'],
  ],
  queries: [
    ['p.le loreto', 'piazzale loreto'],
    ['p.tta nilo', 'piazzetta nilo'],
    ['c.da san nicola', 'contrada san nicola'],
    ['loc. san martino', 'localita san martino'],
    ['piazza navona', 'pl navona'],
    ['pza san marco', 'pl san marco'],
    ['c so buenos aires', 'corso buenos aires'],
  ],
  postcodes: [
    ['00184', '00184'],
    ['20121', '20121'],
    ['80132', '80132'],
    ['50122', '50122'],
    ['10121', '10121'],
  ],
  notPostcodes: [
    '0018',
    '001840',
  ],
  partialPostcodes: [
    '001',
  ],
  formats: [
    [{ number: '1', street: 'Via Roma', city: 'Roma', state: 'RM', postcode: '00184' }, 'Via Roma 1, 00184 Roma RM'],
    [{ number: '10', street: 'Corso Buenos Aires', unit: 'int. 5', city: 'Milano', state: 'MI', postcode: '20124' }, 'Corso Buenos Aires 10 int. 5, 20124 Milano MI'],
  ],
})
