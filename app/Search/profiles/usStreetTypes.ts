/**
 * The official short forms of US street types (#301), each with the word it
 * stands for, folded.
 *
 * `US_TYPES_AFTER` close a name (`Manchester Xing`): the Postal Service's
 * Publication 28, Appendix C1, and the Census Bureau's TIGER/Line 2026
 * documentation, Appendix D, where it shortens a street type differently.
 * `US_TYPES_BEFORE` open one (`Cll Seis`): the Spanish types of Appendix D,
 * which registers write out.
 *
 * Many are words or codes of their own elsewhere in a name (`Pt`, `Un`, `Via`,
 * `Is`), so read one only where its table says it stands.
 */

export const US_TYPES_AFTER: ReadonlyMap<string, string> = new Map(Object.entries({
  // Publication 28, Appendix C1.
  aly: 'alley', anx: 'anex', arc: 'arcade', ave: 'avenue', byu: 'bayou', bch: 'beach', bnd: 'bend', blf: 'bluff', blfs: 'bluffs',
  btm: 'bottom', blvd: 'boulevard', br: 'branch', brg: 'bridge', brk: 'brook', brks: 'brooks', bg: 'burg', bgs: 'burgs', byp: 'bypass',
  cp: 'camp', cyn: 'canyon', cpe: 'cape', cswy: 'causeway', ctr: 'center', ctrs: 'centers', cir: 'circle', cirs: 'circles', clf: 'cliff',
  clfs: 'cliffs', clb: 'club', cmn: 'common', cmns: 'commons', cor: 'corner', cors: 'corners', crse: 'course', ct: 'court', cts: 'courts',
  cv: 'cove', cvs: 'coves', crk: 'creek', cres: 'crescent', crst: 'crest', xing: 'crossing', xrd: 'crossroad', xrds: 'crossroads',
  curv: 'curve', dl: 'dale', dm: 'dam', dv: 'divide', dr: 'drive', drs: 'drives', est: 'estate', ests: 'estates', expy: 'expressway',
  ext: 'extension', exts: 'extensions', fls: 'falls', fry: 'ferry', fld: 'field', flds: 'fields', flt: 'flat', flts: 'flats', frd: 'ford',
  frds: 'fords', frst: 'forest', frg: 'forge', frgs: 'forges', frk: 'fork', frks: 'forks', ft: 'fort', fwy: 'freeway', gdn: 'garden',
  gdns: 'gardens', gtwy: 'gateway', gln: 'glen', glns: 'glens', grn: 'green', grns: 'greens', grv: 'grove', grvs: 'groves', hbr: 'harbor',
  hbrs: 'harbors', hvn: 'haven', hts: 'heights', hwy: 'highway', hl: 'hill', hls: 'hills', holw: 'hollow', inlt: 'inlet', is: 'island',
  iss: 'islands', jct: 'junction', jcts: 'junctions', ky: 'key', kys: 'keys', knl: 'knoll', knls: 'knolls', lk: 'lake', lks: 'lakes',
  lndg: 'landing', ln: 'lane', lgt: 'light', lgts: 'lights', lf: 'loaf', lck: 'lock', lcks: 'locks', ldg: 'lodge', mnr: 'manor',
  mnrs: 'manors', mdw: 'meadow', mdws: 'meadows', ml: 'mill', mls: 'mills', msn: 'mission', mtwy: 'motorway', mt: 'mount', mtn: 'mountain',
  mtns: 'mountains', nck: 'neck', orch: 'orchard', opas: 'overpass', pkwy: 'parkway', psge: 'passage', pne: 'pine', pnes: 'pines',
  pl: 'place', pln: 'plain', plns: 'plains', plz: 'plaza', pt: 'point', pts: 'points', prt: 'port', prts: 'ports', pr: 'prairie',
  radl: 'radial', rnch: 'ranch', rpd: 'rapid', rpds: 'rapids', rst: 'rest', rdg: 'ridge', rdgs: 'ridges', riv: 'river', rd: 'road',
  rds: 'roads', rte: 'route', shl: 'shoal', shls: 'shoals', shr: 'shore', shrs: 'shores', skwy: 'skyway', spg: 'spring', spgs: 'springs',
  sq: 'square', sqs: 'squares', sta: 'station', stra: 'stravenue', strm: 'stream', st: 'street', sts: 'streets', smt: 'summit',
  ter: 'terrace', trwy: 'throughway', trce: 'trace', trak: 'track', trfy: 'trafficway', trl: 'trail', trlr: 'trailer', tunl: 'tunnel',
  tpke: 'turnpike', upas: 'underpass', un: 'union', uns: 'unions', vly: 'valley', vlys: 'valleys', via: 'viaduct', vw: 'view', vws: 'views',
  vlg: 'village', vlgs: 'villages', vl: 'ville', vis: 'vista', wl: 'well', wls: 'wells',
  // TIGER/Line, Appendix D, where it differs. `Exn` is not in it, but its files write it for Extension.
  crs: 'course', exn: 'extension', mssn: 'mission', orchrds: 'orchards', xroad: 'crossroads',
}))

/**
 * Short forms that counties' registers use and neither table above has, each
 * with its official form (#349): Alameda County, California has `Mission Bl`.
 */
export const US_TYPES_IN_REGISTERS: ReadonlyMap<string, string> = new Map(Object.entries({
  bl: 'blvd', lp: 'loop', pw: 'pkwy', wk: 'walk',
}))

export const US_TYPES_BEFORE: ReadonlyMap<string, string> = new Map(Object.entries({
  cll: 'calle', cmt: 'caminito', cam: 'camino', carr: 'carretera', cer: 'cerrada', ent: 'entrada', pso: 'paseo', pla: 'placita', ver: 'vereda',
}))
