import { Action } from '@stacksjs/actions/runtime'
import { webhookEventCatalogue } from '@stacksjs/notifications/webhooks'
import { response } from '@stacksjs/router'

/** The events a webhook endpoint may subscribe to (#86), with what each means. */
export default new Action({
  name: 'ListWebhookEventsAction',
  description: 'List the webhook event types',
  method: 'GET',

  async handle() {
    return response.json({ data: webhookEventCatalogue() })
  },
})
