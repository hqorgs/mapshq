import type { NotificationPayload } from '@stacksjs/notifications'
import type { AbuseAction } from '../Models/AbuseSignal'
import type { SignalName } from '../Security/enumeration'
import { config } from '@stacksjs/config'

export interface AbuseCase {
  action: AbuseAction
  keyId: number
  keyName: string
  teamId: number
  windowStart: Date
  requests: number
  score: number
  signals: Record<SignalName, number>
}

const SIGNAL_TEXT: Record<SignalName, string> = {
  distinctPrefixes: 'most requests began with a prefix not seen before',
  prefixSequence: 'successive requests stepped through the alphabet',
  houseNumberWalk: 'requests walked consecutive house numbers on one street',
  proximitySweep: 'the proximity point moved on almost every request',
  noSession: 'suggest calls carried no session and nothing was retrieved',
}

const reasons = (signals: Record<SignalName, number>): string[] =>
  (Object.entries(signals) as Array<[SignalName, number]>).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).map(([name]) => SIGNAL_TEXT[name])

/** To the MapsHQ team (#67): what was seen on which key, and what was done. */
export function abuseDetected(c: AbuseCase): NotificationPayload {
  const what = c.action === 'suspended' ? 'suspended' : c.action === 'throttled' ? `throttled to ${config.mapshq.abuse.throttle.perSecond} request(s) per second for ${config.mapshq.abuse.throttle.minutes} minutes` : 'flagged'
  return {
    subject: `MapsHQ abuse: key ${c.keyId} ${c.action} (score ${c.score.toFixed(2)})`,
    body: [
      `Key ${c.keyId} ("${c.keyName}") of team ${c.teamId} was ${what}.`,
      `In the ${config.mapshq.abuse.windowMinutes} minutes from ${c.windowStart.toISOString()} it made ${c.requests.toLocaleString('en-US')} requests, and ${reasons(c.signals).join('; ') || 'several weak signals added up'}.`,
      `Signals: ${(Object.entries(c.signals) as Array<[string, number]>).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}.`,
      c.action === 'suspended' ? 'The account owner was emailed. Reinstate the key with unsuspendApiKey once reviewed.' : '',
    ].filter(Boolean).join('\n\n'),
    data: { ...c, windowStart: c.windowStart.toISOString() },
  }
}

/** To the account owner when a key is suspended (#67): why, and how to get it back. */
export function keySuspendedForAbuse(c: AbuseCase): NotificationPayload {
  return {
    subject: `MapsHQ: your API key "${c.keyName}" is suspended`,
    body: [
      `We suspended your API key "${c.keyName}" because its requests looked like an attempt to copy our address data rather than to look up addresses: ${reasons(c.signals).join('; ') || 'its pattern of requests'}.`,
      'Bulk copying is not allowed under the acceptable use policy. Requests with this key are refused with `key_suspended` until it is reinstated; your other keys keep working.',
      'If this was a mistake, for example a test that replayed a list of addresses, reply to this email and tell us what the key is used for, and we will review it. If you need many addresses geocoded at once, tell us that too.',
    ].join('\n\n'),
    data: { keyId: c.keyId, windowStart: c.windowStart.toISOString() },
  }
}
