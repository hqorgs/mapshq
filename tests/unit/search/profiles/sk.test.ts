import { profileTable } from './table'

profileTable('SK', {
  streets: [
    ['Hlavné námestie', 'hlavne nam'],
    ['Obchodná', 'obchodna'],
    ['Námestie SNP', 'nam snp'],
    ['Štúrova', 'sturova'],
    ['Michalská', 'michalska'],
    ['Hviezdoslavovo námestie', 'hviezdoslavovo nam'],
    ['Hlavná ulica', 'hlavna ul'],
    ['Trieda SNP', 'tr snp'],
    ['Rázusovo nábrežie', 'razusovo nabr'],
    ['Panská', 'panska'],
    ['Mlynské nivy', 'mlynske nivy'],
    ['Laurinská', 'laurinska'],
    ['Nám. SNP', 'nam snp'],
  ],
  queries: [
    ['namestie snp', 'nam snp'],
  ],
  postcodes: [
    ['811 01', '811 01'],
    ['81101', '811 01'],
    ['040 01', '040 01'],
    ['949 01', '949 01'],
    ['010 01', '010 01'],
  ],
  notPostcodes: [
    '111 01',
    '8110',
  ],
  partialPostcodes: [
    '811',
  ],
  formats: [
    [{ number: '1', street: 'Michalská', city: 'Bratislava', postcode: '81101' }, 'Michalská 1, 811 01 Bratislava'],
  ],
})
