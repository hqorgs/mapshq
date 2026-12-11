import { Action } from '@stacksjs/actions/runtime'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { response } from '@stacksjs/router'
import { confirmSnsSubscription, SnsMessageError, verifySnsMessage } from '@stacksjs/ts-cloud'
import { alertFromSnsNotification } from '../../Ops/alarmMessages'
import { raiseAlert } from '../../Ops/alerts'

/**
 * `POST /api/ops/alarms` (#96): the HTTPS subscriber of the
 * `mapshq-production-alarms` SNS topic, which every CloudWatch alarm and AWS
 * budget in config/cloud.ts notifies. Only a message SNS signed, from that
 * topic, is accepted. A subscription request is confirmed; a notification is
 * mailed to ops through CommsHQ and reported to BugHQ (app/Ops/alerts.ts).
 */
export default new Action({
  name: 'AlarmNotificationAction',
  description: 'Receive CloudWatch alarm and AWS budget notifications from SNS (#96)',
  method: 'POST',

  async handle(request) {
    // SNS posts JSON as text/plain, so read the body as text.
    const body = await (request as unknown as Request).text()
    let message
    try {
      message = await verifySnsMessage(body, { topicArns: config.mapshq.ops.alarmTopicArns })
    }
    catch (error) {
      if (error instanceof SnsMessageError) {
        log.warn(`[ops] refused an alarm-topic message: ${error.message}`)
        return response.json({ error: 'Not a signed message from the alarm topic' }, 403)
      }
      throw error
    }

    if (message.Type === 'SubscriptionConfirmation') {
      await confirmSnsSubscription(message)
      log.info(`[ops] confirmed the subscription to ${message.TopicArn}`)
      return response.json({ ok: true, confirmed: true }, 200)
    }
    if (message.Type !== 'Notification')
      return response.json({ ok: true }, 200)

    const alert = alertFromSnsNotification(message.Subject, message.Message)
    if (!alert)
      return response.json({ ok: true, raised: false }, 200)
    const delivery = await raiseAlert({ ...alert, data: { ...alert.data, snsMessageId: message.MessageId } })
    return response.json({ ok: true, raised: true, ...delivery }, 200)
  },
})
