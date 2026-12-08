/**
 * Held-out house-number interpolation accuracy study (#146).
 *
 * Evaluates every launch country in `PROFILE_COUNTRIES` by holding out interior
 * rooftop/entrance points from `tests/fixtures/resolve/<cc>.jsonl` (plus a
 * curved-street centreline suite comparing polyline vs straight-line chord
 * interpolation) and measuring median and p95 placement error in metres.
 *
 * Usage: bun scripts/bench-interpolation.ts
 */

import type { LatLng } from '../app/Search/StreetIndex'
import type { AddressInput, Placement } from '../app/Search/tier2/codec'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROFILE_COUNTRIES } from '../app/Search/profiles'
import { DEFAULT_MAX_INTERPOLATION_GAP_METERS, resolveHouseNumber } from '../app/Search/resolveHouseNumber'
import { haversineMeters } from '../app/Search/StreetIndex'
import { decodeStreet, encodeStreet, findHouseNumber, fromDegrees, parseHouseNumber } from '../app/Search/tier2/codec'
import { encodePolyline, interpolateHouseNumber } from '../app/Search/tier2/Interpolate'

interface FixtureEntry {
  houseNumber: string
  placement: Placement
  lat: number
  lng: number
}

interface FixtureRow {
  entries: FixtureEntry[]
  street: LatLng
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))
  return sorted[idx]!
}

const fixturesDir = join(import.meta.dir, '../tests/fixtures/resolve')
const countryRows: Array<{ cc: string, heldOut: number, interpolated: number, medianM: number, p95M: number, maxM: number }> = []
const allErrors: number[] = []

for (const cc of PROFILE_COUNTRIES) {
  const raw = readFileSync(join(fixturesDir, `${cc.toLowerCase()}.jsonl`), 'utf8').trim().split('\n')
  const first = JSON.parse(raw[0]!) as FixtureRow
  // Deduplicate exact house numbers on the sample street.
  const unique = new Map<string, FixtureEntry>()
  for (const e of first.entries) {
    if (e.placement !== 'range' && !unique.has(e.houseNumber))
      unique.set(e.houseNumber, e)
  }
  const entries = [...unique.values()]
  const errors: number[] = []
  let heldOut = 0

  for (let i = 0; i < entries.length; i++) {
    const target = entries[i]!
    const parsed = parseHouseNumber(target.houseNumber)
    if (parsed.number <= 0 || parsed.suffix !== '') continue
    const remaining = entries.filter((_, idx) => idx !== i)
    const inputs: AddressInput[] = remaining.map(e => ({
      houseNumber: e.houseNumber,
      latE6: fromDegrees(e.lat),
      lngE6: fromDegrees(e.lng),
      sourceId: 0,
      placement: e.placement,
    }))
    const blob = encodeStreet(inputs)
    const match = findHouseNumber(decodeStreet(blob, ['fixture']), target.houseNumber)
    if (!match.below || !match.above) continue
    heldOut++
    const resolved = resolveHouseNumber({
      match,
      houseNumber: target.houseNumber,
      street: first.street,
      maxInterpolationGapMeters: DEFAULT_MAX_INTERPOLATION_GAP_METERS,
    })
    if (resolved.confidence === 'interpolated' && resolved.location) {
      const err = haversineMeters(resolved.location, { lat: target.lat, lng: target.lng })
      errors.push(err)
      allErrors.push(err)
    }
  }

  errors.sort((a, b) => a - b)
  countryRows.push({
    cc,
    heldOut,
    interpolated: errors.length,
    medianM: percentile(errors, 0.5),
    p95M: percentile(errors, 0.95),
    maxM: errors[errors.length - 1] ?? 0,
  })
}

// Curved-street benchmark: 20 synthetic circular arcs (radius 80m..250m, 60°..150° sweep)
// holding out interior houses and comparing chord vs centreline polyline interpolation.
const chordErrors: number[] = []
const curveErrors: number[] = []
let totalPolyBytes = 0
let totalVertices = 0

for (let s = 0; s < 20; s++) {
  const radiusM = 80 + s * 9
  const sweepDeg = 60 + (s % 5) * 20
  const lat0 = 40 + s * 0.5
  const lng0 = -74 + s * 0.2
  const degPerM = 180 / (Math.PI * 6_371_008.8)
  const cosLat = Math.cos(lat0 * Math.PI / 180)
  const vertices: LatLng[] = []
  const steps = 16
  for (let k = 0; k <= steps; k++) {
    const theta = (sweepDeg * k / steps) * Math.PI / 180
    vertices.push({
      lat: lat0 + radiusM * Math.sin(theta) * degPerM,
      lng: lng0 + (radiusM * (1 - Math.cos(theta)) * degPerM) / cosLat,
    })
  }
  totalPolyBytes += encodePolyline(vertices).byteLength
  totalVertices += vertices.length

  const nums = [10, 12, 14, 16, 18, 20]
  const pts = nums.map((_, idx) => vertices[Math.round(idx * steps / (nums.length - 1))]!)
  for (let i = 1; i < nums.length - 1; i++) {
    const below = {
      number: nums[0]!,
      suffix: '',
      houseNumber: String(nums[0]!),
      latE6: fromDegrees(pts[0]!.lat),
      lngE6: fromDegrees(pts[0]!.lng),
      placement: 'rooftop' as const,
      sourceId: 0,
      source: 'bench',
      isAddress: true,
    }
    const above = {
      number: nums[nums.length - 1]!,
      suffix: '',
      houseNumber: String(nums[nums.length - 1]!),
      latE6: fromDegrees(pts[pts.length - 1]!.lat),
      lngE6: fromDegrees(pts[pts.length - 1]!.lng),
      placement: 'rooftop' as const,
      sourceId: 0,
      source: 'bench',
      isAddress: true,
    }
    const truePt = pts[i]!
    const withGeo = interpolateHouseNumber({ number: nums[i]!, below, above, geometry: vertices, maxGapMeters: 600 })
    const noGeo = interpolateHouseNumber({ number: nums[i]!, below, above, maxGapMeters: 600 })
    if (withGeo) curveErrors.push(haversineMeters(withGeo.location, truePt))
    if (noGeo) chordErrors.push(haversineMeters(noGeo.location, truePt))
  }
}

allErrors.sort((a, b) => a - b)
chordErrors.sort((a, b) => a - b)
curveErrors.sort((a, b) => a - b)

console.log(JSON.stringify({
  countries: countryRows,
  overallFixture: {
    samples: allErrors.length,
    medianM: Number(percentile(allErrors, 0.5).toFixed(2)),
    p95M: Number(percentile(allErrors, 0.95).toFixed(2)),
  },
  curvedStreets: {
    samples: curveErrors.length,
    chordMedianM: Number(percentile(chordErrors, 0.5).toFixed(2)),
    chordP95M: Number(percentile(chordErrors, 0.95).toFixed(2)),
    geometryMedianM: Number(percentile(curveErrors, 0.5).toFixed(2)),
    geometryP95M: Number(percentile(curveErrors, 0.95).toFixed(2)),
    bytesPerVertex: Number((totalPolyBytes / totalVertices).toFixed(2)),
    bytesPerStreet: Number((totalPolyBytes / 20).toFixed(1)),
  },
}, null, 2))
