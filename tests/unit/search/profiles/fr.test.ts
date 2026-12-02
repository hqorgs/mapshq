import { profileTable } from './table'

profileTable('FR', {
  streets: [
    ['Rue de Rivoli', 'rue de rivoli'],
    ['Avenue des Champs-Élysées', 'ave des champs elysees'],
    ['Boulevard Saint-Germain', 'blvd st germain'],
    ['Place de la Concorde', 'pl de la concorde'],
    ['Quai d\'Orsay', 'quai d orsay'],
    ['Rue du Faubourg Saint-Honoré', 'rue du fbg st honore'],
    ['Impasse des Lilas', 'imp des lilas'],
    ['Allée des Cygnes', 'allee des cygnes'],
    ['Chemin de la Croix', 'ch de la croix'],
    ['Cours Mirabeau', 'crs mirabeau'],
    ['Route de Lyon', 'rte de lyon'],
    ['Rue Sainte-Catherine', 'rue ste catherine'],
    ['Square du Temple', 'sq du temple'],
    ['Passage des Panoramas', 'pass des panoramas'],
  ],
  queries: [
    ['av des champs elysees', 'ave des champs elysees'],
    ['bd st germain', 'blvd st germain'],
    ['rue du fbg st honore', 'rue du fbg st honore'],
  ],
  postcodes: [
    ['75008', '75008'],
    ['13001', '13001'],
    ['69002', '69002'],
    ['06000', '06000'],
    ['97100', '97100'],
    ['F-75008', '75008'],
  ],
  notPostcodes: [
    '7500',
    '750080',
  ],
  partialPostcodes: [
    '75',
    '750',
  ],
  formats: [
    [{ number: '1', street: 'Rue de Rivoli', city: 'Paris', postcode: '75001' }, '1 Rue de Rivoli, 75001 Paris'],
    [{ number: '12 bis', street: 'Rue de la Paix', unit: 'Bât. B', city: 'Paris', postcode: '75002' }, '12 bis Rue de la Paix Bât. B, 75002 Paris'],
  ],
})
