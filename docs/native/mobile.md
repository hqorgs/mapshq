# MapsHQ Companion App for iOS and Android (#137)

The companion mobile app surfaces MapsHQ account usage, active alerts, and push notifications for quota thresholds and StatusHQ incidents. It reuses the signed-in session helpers and `Overview` / `Alerts` views shared with MapsHQ Studio (#132, #133).

## Build and publish commands (Craft / Stacks Mobile)

- **Development simulator / emulator:**
  - iOS: `buddy mobile:dev --ios`
  - Android: `buddy mobile:dev --android`
- **Release archives:**
  - iOS (TestFlight / App Store Connect): `buddy mobile:build --ios --release`
  - Android (Play Console AAB): `buddy mobile:build --android --release`

## Push notification drivers & token registration

Push credentials live in `config/services.ts` (`apns` for iOS, `fcm` for Android) and are encrypted in `.env.production`:

- **APNs (iOS):** `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY` (`.p8` key), `APNS_TOPIC` (`org.mapshq.companion`), `APNS_ENVIRONMENT` (`production` | `sandbox`).
- **FCM (Android):** `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` (Firebase service account).

When the companion app signs in and receives a device token, it registers via `POST /api/devices` (`app/Actions/Device/RegisterDeviceAction.ts`, model `app/Models/Device.ts`) with `{ platform: 'ios' | 'android', token, appVersion, alertsQuota, alertsIncidents }`. Signing out calls `DELETE /api/devices/{id}` so notifications stop immediately.

### What is pushed, and to whom

- **Quota notices:** when a meter reaches 80% or 100% of its monthly allowance, the members the notice mails (owners and billing members, by their notification settings) also hear it on each device they registered on that team with `alertsQuota` on (`app/Billing/notices.ts`, `app/Notifications/pushAlerts.ts`). The push goes out once the notice is recorded, so a retried scan never rings twice.
- **StatusHQ incidents:** every device with `alertsIncidents` on, whose user is still an active member of the team it was registered on, hears each incident as it opens and as it resolves, once each.
  - StatusHQ posts them to `POST /api/webhooks/statushq` (`app/Actions/Status/StatusHqWebhookAction.ts`).
  - Set it up by adding a **Webhook** notification channel in StatusHQ, with URL `https://api.mapshq.org/api/webhooks/statushq` and the header `Authorization: Bearer <STATUSHQ_WEBHOOK_SECRET>`. Attach it to the MapsHQ monitors.
  - StatusHQ doesn't sign its webhooks, so that secret is what authenticates them. Without it the endpoint answers 503.
- Turning a switch off on a device stops that kind of push to it at the next alert.
- **The Alerts screen** lists what was sent, newest first: each quota notice for the members it mailed, and each incident for users with a device that takes incident alerts. It reads `GET /api/alerts`, and each alert stays unread until marked with `POST /api/alerts/{id}/read`. They are kept as the framework's database notifications (`notifications`, types `quota_threshold` and `status_incident`).

## App Store & Play Store privacy summary

- **Data collected:** account email/session token (stored only in iOS Keychain / Android Keystore) and push notification device token for user-selected alerts.
- **Data not collected:** no background location, no contacts, no advertising identifiers, and no cross-app tracking.
- **Deletion:** deleting a MapsHQ account or unregistering a device removes its `devices` rows immediately.

## Store listing

The same listing for the App Store and Google Play. Update it here first, then copy it into App Store Connect and the Play Console.

- **Name:** MapsHQ
- **Subtitle (App Store, 30 characters max) / short description (Play, 80 max):** Usage and alerts for MapsHQ
- **Category:** Developer Tools (App Store), Tools (Play)
- **Bundle id / application id:** `org.mapshq.companion`
- **Description:**

  > Keep an eye on your MapsHQ account from your phone. See this period's requests, sessions and permanent geocodes against your plan's allowance, with the last 30 days charted. Get a push notification when a meter reaches 80% or 100% of its allowance, and when a MapsHQ service incident opens or resolves. Choose which alerts ring on each device.
  >
  > You need a MapsHQ account to sign in. The app reads your usage and alerts and changes nothing else in your account.

- **Keywords (App Store, 100 characters max):** geocoding,address,autocomplete,maps,api,usage,quota,alerts,developer
- **Support URL:** https://mapshq.org/support
- **Privacy policy URL:** https://mapshq.org/legal/privacy
- **Marketing URL:** https://mapshq.org
- **Screenshots:** every run of `.github/workflows/mobile.yml` launches the app and uploads screenshots in the `companion-ios` and `companion-android` artifacts. Take the store sizes (6.9" and 6.5" iPhone, and a Play phone) from those runs after signing in to a demo account, so the screenshots show real screens.
- **Age rating:** 4+ (App Store), Everyone (Play). No user-generated content, purchases or ads.
- **Data safety (Play) and privacy labels (App Store):** as in the privacy summary above. Contact info (email) is linked to the user for app functionality, a device ID (the push token) is used for app functionality, and nothing is used for tracking.
