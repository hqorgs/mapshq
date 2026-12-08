import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `geofence:entered` → `geofence.entered` (#183). */
export default defineListener({
  listensTo: 'geofence:entered',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'geofence.entered', {
      geofence_id: event.geofenceId,
      geofence_name: event.geofenceName,
      subject: event.subject,
      lat: event.lat,
      lng: event.lng,
      timestamp: event.timestamp,
      metadata: event.metadata,
    }, `geofence.entered:${event.geofenceId}:${event.subject}:${event.timestamp}`)
  },
})
