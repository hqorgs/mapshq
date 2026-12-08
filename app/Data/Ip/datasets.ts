/**
 * The IP geolocation datasets (#157, ADR 0010) and where each is downloaded.
 *
 * The location layer merges two databases, so that as many addresses as
 * possible have a location (`app/Data/Ip/merge.ts`):
 *
 * - IP2Location LITE DB11 leads: it locates more of the IPv4 space to a city
 *   than DB-IP Lite (3.688 against 3.585 billion addresses in the December
 *   2026 releases), carries postcodes, and is released twice a month.
 * - DB-IP IP to City Lite fills the ranges DB11 leaves without a city, or
 *   without a country, when the two agree on the country.
 *
 * The network layer (the autonomous system that announces a range) is merged
 * the same way from IP2Location ASN LITE and DB-IP IP to ASN Lite.
 *
 * Each is a worldwide database on a licence row of its own
 * (docs/legal/data-licences.md S44 to S47), like the timezone index (S41),
 * not a `DataSource`: that registry describes each country's address sources.
 * Every IP answer credits the datasets it was read from.
 */

export type IpDatasetSlug = 'ip2location-lite-db11' | 'dbip-city-lite' | 'ip2location-lite-asn' | 'dbip-asn-lite'

export interface IpDataset {
  slug: IpDatasetSlug
  name: string
  licenceRow: string
  licenseSpdx: string
  licenseUrl: string
  /** The credit each answer read from this dataset carries, as the licensor words it. */
  attribution: string
  url: string
  /** `location` (country, region, city, point) or `network` (the AS). */
  layer: 'location' | 'network'
}

export const IP_DATASETS: Record<IpDatasetSlug, IpDataset> = {
  'ip2location-lite-db11': {
    slug: 'ip2location-lite-db11',
    name: 'IP2Location LITE DB11',
    licenceRow: 'S44',
    licenseSpdx: 'CC-BY-SA-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    attribution: 'MapsHQ uses the IP2Location LITE database for IP geolocation. https://www.ip2location.com',
    url: 'https://lite.ip2location.com/database/db11-ip-country-region-city-latitude-longitude-zipcode-timezone',
    layer: 'location',
  },
  'dbip-city-lite': {
    slug: 'dbip-city-lite',
    name: 'DB-IP IP to City Lite',
    licenceRow: 'S45',
    licenseSpdx: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'IP Geolocation by DB-IP (https://db-ip.com)',
    url: 'https://db-ip.com/db/download/ip-to-city-lite',
    layer: 'location',
  },
  'ip2location-lite-asn': {
    slug: 'ip2location-lite-asn',
    name: 'IP2Location ASN LITE',
    licenceRow: 'S46',
    licenseSpdx: 'CC-BY-SA-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    attribution: 'MapsHQ uses the IP2Location ASN LITE database for autonomous system lookup. https://www.ip2location.com',
    url: 'https://lite.ip2location.com/database/asn-ip-address-to-asn-mapping',
    layer: 'network',
  },
  'dbip-asn-lite': {
    slug: 'dbip-asn-lite',
    name: 'DB-IP IP to ASN Lite',
    licenceRow: 'S47',
    licenseSpdx: 'CC-BY-4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    attribution: 'IP Geolocation by DB-IP (https://db-ip.com)',
    url: 'https://db-ip.com/db/download/ip-to-asn-lite',
    layer: 'network',
  },
}

/** Lead and fill per layer: the order the merge reads them in. */
export const LOCATION_SOURCES: readonly [IpDatasetSlug, IpDatasetSlug] = ['ip2location-lite-db11', 'dbip-city-lite']
export const NETWORK_SOURCES: readonly [IpDatasetSlug, IpDatasetSlug] = ['ip2location-lite-asn', 'dbip-asn-lite']

/** One file a refresh downloads. */
export interface IpDownload {
  /** Stable name of the file in the download cache. */
  key: 'db11-v4' | 'db11-v6' | 'asn-v4' | 'asn-v6' | 'dbip-city' | 'dbip-asn'
  dataset: IpDatasetSlug
  url: string
  /** The MD5 of the downloaded file, published beside it (IP2Location's public folder). */
  md5Url?: string
  /** `zip` (the CSV is the entry ending `.CSV`) or `gzip`. */
  format: 'zip' | 'gzip'
}

const IP2LOCATION_PUBLIC = 'https://download.ip2location.com/lite/ip2location'
const IP2LOCATION_CODES = { 'db11-v4': 'DB11LITECSV', 'db11-v6': 'DB11LITECSVIPV6', 'asn-v4': 'DBASNLITE', 'asn-v6': 'DBASNLITEIPV6' } as const
const IP2LOCATION_FILES = {
  'db11-v4': 'db11/IP2LOCATION-LITE-DB11.CSV.ZIP',
  'db11-v6': 'db11/IP2LOCATION-LITE-DB11.IPV6.CSV.ZIP',
  'asn-v4': 'asn/IP2LOCATION-LITE-ASN.CSV.ZIP',
  'asn-v6': 'asn/IP2LOCATION-LITE-ASN.IPV6.CSV.ZIP',
} as const

/** `2026-12` for a date, in UTC: DB-IP names its monthly files this way. */
export function dbipMonth(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * The files to download. With an IP2Location account token
 * (`ip.ip2locationToken`) IP2Location files come from the account download
 * service, as its README asks; without one, from IP2Location's public LITE
 * folder, which publishes an MD5 beside each file. DB-IP's monthly files need
 * no account; `month` picks the release (`2026-12`).
 */
export function ipDownloads(options: { ip2locationToken?: string, month: string }): IpDownload[] {
  const ip2location = (Object.keys(IP2LOCATION_FILES) as Array<keyof typeof IP2LOCATION_FILES>).map((key): IpDownload => {
    const dataset: IpDatasetSlug = key.startsWith('db11') ? 'ip2location-lite-db11' : 'ip2location-lite-asn'
    if (options.ip2locationToken)
      return { key, dataset, url: `https://www.ip2location.com/download/?token=${encodeURIComponent(options.ip2locationToken)}&file=${IP2LOCATION_CODES[key]}`, format: 'zip' }
    const url = `${IP2LOCATION_PUBLIC}/${IP2LOCATION_FILES[key]}`
    return { key, dataset, url, md5Url: `${url}.md5`, format: 'zip' }
  })
  return [
    ...ip2location,
    { key: 'dbip-city', dataset: 'dbip-city-lite', url: `https://download.db-ip.com/free/dbip-city-lite-${options.month}.csv.gz`, format: 'gzip' },
    { key: 'dbip-asn', dataset: 'dbip-asn-lite', url: `https://download.db-ip.com/free/dbip-asn-lite-${options.month}.csv.gz`, format: 'gzip' },
  ]
}

/** The credit lines for the datasets an answer was read from, deduplicated, in a stable order. */
export function ipAttribution(slugs: Iterable<IpDatasetSlug>): string {
  const lines = new Set<string>()
  for (const slug of Object.keys(IP_DATASETS) as IpDatasetSlug[]) {
    if ([...slugs].includes(slug))
      lines.add(IP_DATASETS[slug].attribution)
  }
  return [...lines].join('; ')
}
