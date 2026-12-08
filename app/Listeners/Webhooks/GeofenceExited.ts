import { defineListener } from '@stacksjs/events'
import { sendTeamWebhook } from '../../Webhooks/customer'

/** `geofence:exited` → `geofence.exited` (#183). */
export default defineListener({
  listensTo: 'geofence:exited',
  async handle(event) {
    await sendTeamWebhook(event.teamId, 'geofence.exited', {
      geofence_id: event.geofenceId,
      geofence_name: event.geofenceName,
      subject: event.subject,
      lat: event.lat,
      lng: event.lng,
      timestamp: event.timestamp,
      metadata: event.metadata,
    }, `geofence.exited:${event.geofenceId}:${event.subject}:${event.timestamp}`)
  },
})
