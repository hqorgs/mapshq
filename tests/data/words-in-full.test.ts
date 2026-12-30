import { describe, expect, it } from 'bun:test'
import { frenchStreet } from '../../app/Data/FrenchNames'
import { wordsInFull } from '../../app/Data/WordsInFull'

describe('words a register shortens, written in full (#472)', () => {
  it.each([
    ['Calle Fco Ferrer Pastor', '46600', 'Calle Francisco Ferrer Pastor'],
    ['Calle Fco.de Quevedo', '30300', 'Calle Francisco de Quevedo'],
    ['Calle Dr. Eduardo Díaz Ferron', '41640', 'Calle Doctor Eduardo Díaz Ferron'],
    ['Calle Sta María', '42330', 'Calle Santa María'],
    ['Calle Gral Prim', '43530', 'Calle General Prim'],
    ['Calle Leonardo Hdez Tolosa', '06010', 'Calle Leonardo Hernández Tolosa'],
    ['Pasaje Visitación Álvarez Fdez', '39520', 'Pasaje Visitación Álvarez Fernández'],
    ['Calle Hnos Machado', '45200', 'Calle Hermanos Machado'],
    ['Diseminados Ctra Bailén-Motril', '23009', 'Diseminados Carretera Bailén-Motril'],
    ['Camino Pampaloas-Sta Mariña', '36770', 'Camino Pampaloas-Santa Mariña'],
    ['Lugar Igrexa - Toiriz Sta.ma', '27430', 'Lugar Igrexa - Toiriz Santa María'],
    ['Lugar Ribela - Cospeito S.ma', '27377', 'Lugar Ribela - Cospeito Santa María'],
    ['Lugar San Eufrasio-Pq Mao St.ma', '27346', 'Lugar San Eufrasio-Pq Mao Santa María'],
    ['Calle Mtro Gonzalo Mnez Catalán', '46620', 'Calle Maestro Gonzalo Martínez Catalán'],
    ['Calle Sancho Abarca, Ntra. Sra.', '50001', 'Calle Sancho Abarca, Nuestra Señora'],
    ['Calle Alc Diego Espino de la Cu', '35250', 'Calle Alcalde Diego Espino de la Cu'],
    ['Avenida Alc. Barnils', '08174', 'Avenida Alcalde Barnils'],
    ['Calle Tte Alc José Rguez', '41970', 'Calle Teniente Alcalde José Rodríguez'],
    ['Calle Nta. Sra. del Valle', '14546', 'Calle Nuestra Señora del Valle'],
    ['Calle del Gl Espartero', '52005', 'Calle del General Espartero'],
    ['Avenida Vg Guadalupe', '10950', 'Avenida Virgen Guadalupe'],
    ['Calle N Sra Fátima', '50500', 'Calle Nuestra Señora Fátima'],
    ['Camino Num 1005', '08192', 'Camino Número 1005'],
    ['Calle Ntra Sra Esperanza', '45870', 'Calle Nuestra Señora Esperanza'],
    ['Calle Pol. Ind. Sur Calle C', '45200', 'Calle Polígono Industrial Sur Calle C'],
  ])('ES: %s (%s) is %s', (name, postcode, shown) => {
    expect(wordsInFull(name, 'ES', postcode)).toBe(shown)
  })

  it('writes the Catalan l·l with its own dot, where Catalan is spoken', () => {
    expect(wordsInFull('Plaza de Ca la Marcel.la', 'ES', '17244')).toBe('Plaza de Ca la Marcel·la')
    expect(wordsInFull('Avinguda Paral.lel', 'ES', '08015')).toBe('Avinguda Paral·lel')
    for (const [name, postcode] of [['Portiel.la', '33812'], ['Carrer L.L. Zamenhof', '08012'], ['Plaza Marcel.la', null]] as const) expect(wordsInFull(name, 'ES', postcode)).toBe(name)
  })

  it('leaves what may be Catalan or Galician, a place or another word', () => {
    // Nostra Senyora in Catalonia, Nosa Señora in Galicia, and no telling without a postcode.
    for (const postcode of ['43719', '32001', null])
      expect(wordsInFull('Avenida Ntra Sra Asunción', 'ES', postcode)).toBe('Avenida Ntra Sra Asunción')
    for (const name of ['Cap Negret', 'Calle Vejer de la Fra', 'Calle Torre St Lluís-Montjui', 'Lugar Santa Uxía - Asma Sta.', 'Lugar Mazaira - Bubal Sta.eu', 'Carretera Toledo-Alc S Juan', 'Carretera VG-20', 'Calle Alcázar', 'Calle N Uno', 'Calle Mar Báltico', 'Carretera CM-412'])
      expect(wordsInFull(name, 'ES', '28001')).toBe(name)
  })

  it.each([
    ['Avenida 3 Pte', 'Avenida 3 Poniente'],
    ['Calle C 4 Pte', 'Calle C 4 Poniente'],
    ['Calle Independencia Nte', 'Calle Independencia Norte'],
    ['Calle Esteban Vaca Calderón Ote.', 'Calle Esteban Vaca Calderón Oriente'],
    ['Calle Gral. Ávila Camacho', 'Calle General Ávila Camacho'],
    ['Calle Fco.I. Madero', 'Calle Francisco I. Madero'],
    ['Calle José Ma Morelos Poniente', 'Calle José María Morelos Poniente'],
    ['Calle José Ma. T. Peláez', 'Calle José María T. Peláez'],
    ['Calle Ntra. Sra. de Lourdes', 'Calle Nuestra Señora de Lourdes'],
    ['Privada Ex-Hda de Durán', 'Privada Ex-Hacienda de Durán'],
    ['Calle Segunda Alfonso MTZ. Dguez.', 'Calle Segunda Alfonso Martínez Domínguez'],
    ['Calle Lic. Guillermo Díaz Gea', 'Calle Licenciado Guillermo Díaz Gea'],
    ['Calle 8 de Oct.', 'Calle 8 de Octubre'],
    ['Calle 1RO. de Mayo', 'Calle 1ro. de Mayo'],
    ['Calle 1O. de May.', 'Calle 1o. de Mayo'],
    ['Cerrada 3A. Cda. de Jalisco', 'Cerrada 3a. Cerrada de Jalisco'],
    ['Cerrada 2A Cda Kucican', 'Cerrada 2a Cerrada Kucican'],
    ['Privada 2RA. Privada de Gardenia', 'Privada 2ra. Privada de Gardenia'],
    ['Calle Pdte. Licenciado Francisco Carbajal', 'Calle Presidente Licenciado Francisco Carbajal'],
  ])('MX: %s is %s', (name, shown) => {
    expect(wordsInFull(name, 'MX')).toBe(shown)
  })

  it('leaves a president, a woman with a title and the lettered streets of Mérida', () => {
    for (const name of ['Calle Pte. Juárez', 'Calle Lic. Marta Ruiz', 'Calle 13A', 'Calle 20-LL Diagonal', 'Calle Francisco May', 'Calle Ma Pilar'])
      expect(wordsInFull(name, 'MX')).toBe(name)
  })

  it.each([
    ['Via Mons Giulio Ghidoni', 'Via Monsignor Giulio Ghidoni'],
    ['Via Gen. Dalla Chiesa', 'Via Generale Dalla Chiesa'],
    ['Via Gen/Le A. Cantore', 'Via Generale A. Cantore'],
    ['Via Dr. Luigi Trucco', 'Via Dottor Luigi Trucco'],
    ['Via Ing.G. Scolari', 'Via Ingegner G. Scolari'],
    ['Via Cap. E. Leoni', 'Via Capitano E. Leoni'],
    ['Strada Prov.le Manduria Per Oria', 'Strada Provinciale Manduria Per Oria'],
    ['Strada Vici.le Speca', 'Strada Vicinale Speca'],
    ['Strada.da Comunale di Nocchi', 'Strada Comunale di Nocchi'],
    ['Via M.te Sei Busi', 'Via Monte Sei Busi'],
    ['Piazza L.da Vinci', 'Piazza Leonardo da Vinci'],
    ['Via G.da Verrazzano', 'Via Giovanni da Verrazzano'],
    ['Via G.da Pordenone', 'Via G.da Pordenone'],
    ['Via Priv.ta Francesco De Roberto', 'Via Privata Francesco De Roberto'],
    ['Via della Nocetta - Loc.ta\' Valle Verde', 'Via della Nocetta - Località Valle Verde'],
    ['Via S.ta Margherita', 'Via Santa Margherita'],
    ['Strada Vic.le Mulino', 'Strada Vicinale Mulino'],
  ])('IT: %s is %s', (name, shown) => {
    expect(wordsInFull(name, 'IT')).toBe(shown)
  })

  it('leaves the German streets of South Tyrol, a peak and a woman\'s title', () => {
    for (const name of ['Dr.-Streiter-Gasse', 'Dr. Josef Noldin Straße', 'Via Cap del Preost', 'Via Dott.ssa Rossi', 'Via Prof.ssa Bianchi', 'Località Fenugus Bau Gen', 'Via Col di Golfo'])
      expect(wordsInFull(name, 'IT')).toBe(name)
  })

  it('writes out a park and a zone in Portugal, and leaves titles as they are signed', () => {
    expect(wordsInFull('Rua do Pq de Campismo', 'PT')).toBe('Rua do Parque de Campismo')
    expect(wordsInFull('Rua Zn Ind II Penafiel', 'PT')).toBe('Rua Zona Industrial II Penafiel')
    expect(wordsInFull('Avenida Dr. Alfredo Magalhães Ramalho', 'PT')).toBe('Avenida Dr. Alfredo Magalhães Ramalho')
  })

  it('writes out a French title behind `du`, a regiment and a suburb', () => {
    expect(['Rue du Lt Maurice Pollono', 'Impasse du Dr Daniel Manassero', 'Rue du 7e Rgt de Cuirassiers', 'Rue du Fbg de Cambrai'].map(frenchStreet))
      .toEqual(['Rue du Lieutenant Maurice Pollono', 'Impasse du Docteur Daniel Manassero', 'Rue du 7e Régiment de Cuirassiers', 'Rue du Faubourg de Cambrai'])
    expect(frenchStreet('Chemin LT 12')).toBe('Chemin LT 12')
  })

  it('writes out an Italian word with a dot inside and a Romanian street\'s kind (#375)', () => {
    expect(['Viale D.co Morea', 'Viale Madonna D.le Grazie'].map(name => wordsInFull(name, 'IT'))).toEqual(['Viale Domenico Morea', 'Viale Madonna delle Grazie'])
    expect(wordsInFull('S.da Principală', 'RO')).toBe('Strada Principală')
    expect(wordsInFull('Strada Dr. Lister', 'RO')).toBe('Strada Dr. Lister')
  })

  it('changes nothing elsewhere', () => {
    for (const [name, country] of [['ks. Ignacego Skorupki', 'PL'], ['Ulica sv. Duha', 'HR'], ['Dr. Tricotstraat', 'BE']] as const)
      expect(wordsInFull(name, country)).toBe(name)
  })
})
