import { Action } from '@stacksjs/actions/runtime'
import { getTraceId } from '@stacksjs/router'
import { TIMEZONE_DATASET } from '../../Data/Timezones'
import { parsePoint } from '../../Search/params'
import { timezoneLookup } from '../../Search/Lookup/TimezoneLookup'
import { parseAt, zoneOffset } from '../../Search/Lookup/timezoneOffset'
import { ApiError, problemResponse, problemResponses } from '../../Support/ApiError'

/**
 * `GET /v1/timezone?lat=&lng=` (#154): the IANA timezone a point is in, with
 * its UTC offset, daylight-saving state and abbreviation now, or at `at`.
 *
 * Every point has an answer: over open water it is the nautical zone for the
 * longitude (`Etc/GMT+5`, 15° wide), marked `nautical: true`. A point on a
 * border gets one of the two zones, always the same one. The offset comes
 * from the server's tz database at request time, so rule changes need no
 * rebuild; the boundaries come with the index release
 * (docs/api/timezone.md).
 */
export default new Action({
  name: 'TimezoneAction',
  description: 'The IANA timezone at a point, with its UTC offset and daylight-saving state',
  method: 'GET',

  responses: {
    200: { description: '`{ timezone, nautical, utc_offset_seconds, dst, abbreviation, at, attribution }`' },
    ...problemResponses('invalid_parameter', 'unavailable', 'internal_error'),
  },
  responseHeaders: {
    'X-MapsHQ-Timezones': { description: 'The timezone boundary release that answered, such as 2026f' },
  },

  async handle(request) {
    try {
      const point = parsePoint(name => request.get(name) as string | null | undefined)
      const at = parseAt(request.get('at'))
      const lookup = timezoneLookup()
      if (!lookup)
        throw new ApiError('unavailable', 'The active release has no timezone index', { retryAfter: 300 })
      const hit = lookup.lookup(point.lat, point.lng)
      if (!hit)
        throw new ApiError('unavailable', 'The timezone index has no zone for this point', { retryAfter: 300 })

      let offset: ReturnType<typeof zoneOffset>
      try {
        offset = zoneOffset(hit.timezone, at)
      }
      catch {
        // The boundaries name a zone this server's tz database does not have yet.
        throw new ApiError('unavailable', `This server's timezone database does not know ${hit.timezone} yet`, { retryAfter: 3600 })
      }

      return new Response(JSON.stringify({
        timezone: hit.timezone,
        nautical: hit.nautical,
        utc_offset_seconds: offset.utcOffsetSeconds,
        dst: offset.dst,
        abbreviation: offset.abbreviation,
        at: at.toISOString(),
        attribution: TIMEZONE_DATASET.attribution,
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          // A given `at` always has the same answer for a release; "now" changes at a DST switch.
          'Cache-Control': request.get('at') ? 'private, max-age=86400' : 'private, max-age=300',
          'X-MapsHQ-Timezones': lookup.version,
        },
      })
    }
    catch (error) {
      return problemResponse(error, getTraceId())
    }
  },
})
