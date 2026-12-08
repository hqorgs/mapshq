import type { LatLngPoint, RoutingProfile } from './engine'
import { config } from '@stacksjs/config'
import { invalidParameter } from '../ApiError'

export function parseProfile(raw: unknown, defaultProfile: RoutingProfile = 'driving'): RoutingProfile {
  if (raw === undefined || raw === null || raw === '')
    return defaultProfile
  const val = String(raw).trim().toLowerCase()
  const allowed = config.mapshq.routing.profiles as readonly string[]
  if (!allowed.includes(val))
    throw invalidParameter('profile', `profile must be one of: ${allowed.join(', ')}`)
  return val as RoutingProfile
}

export function parsePoint(raw: unknown, paramName: string): LatLngPoint {
  if (typeof raw === 'string') {
    const parts = raw.split(',').map(s => Number(s.trim()))
    if (parts.length !== 2 || parts.some(n => !Number.isFinite(n)))
      throw invalidParameter(paramName, `${paramName} must be "lat,lng"`)
    const [lat, lng] = parts as [number, number]
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180)
      throw invalidParameter(paramName, `${paramName} coordinates out of WGS84 bounds`)
    return { lat, lng }
  }
  if (Array.isArray(raw) && raw.length === 2) {
    // GeoJSON [lng, lat]
    const lng = Number(raw[0])
    const lat = Number(raw[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180)
      throw invalidParameter(paramName, `${paramName} must be [lng, lat] within WGS84 bounds`)
    return { lat, lng }
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { lat?: unknown, lng?: unknown, lon?: unknown }
    const lat = Number(obj.lat)
    const lng = Number(obj.lng ?? obj.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180)
      throw invalidParameter(paramName, `${paramName} must have valid lat and lng`)
    return { lat, lng }
  }
  throw invalidParameter(paramName, `${paramName} must be { lat, lng }, [lng, lat], or "lat,lng"`)
}

export function parsePointList(raw: unknown, paramName: string, min: number, max: number): LatLngPoint[] {
  let items: unknown[]
  if (typeof raw === 'string') {
    // Semicolon-separated "lat,lng;lat,lng"
    items = raw.split(';').map(s => s.trim()).filter(Boolean)
  }
  else if (Array.isArray(raw)) {
    items = raw
  }
  else {
    throw invalidParameter(paramName, `${paramName} must be an array of coordinates or semicolon-separated "lat,lng"`)
  }
  if (items.length < min || items.length > max)
    throw invalidParameter(paramName, `${paramName} must contain between ${min} and ${max} points`)
  return items.map((item, i) => parsePoint(item, `${paramName}[${i}]`))
}
