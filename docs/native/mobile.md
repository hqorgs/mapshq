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

## App Store & Play Store privacy summary

- **Data collected:** account email/session token (stored only in iOS Keychain / Android Keystore) and push notification device token for user-selected alerts.
- **Data not collected:** no background location, no contacts, no advertising identifiers, and no cross-app tracking.
- **Deletion:** deleting a MapsHQ account or unregistering a device removes its `devices` rows immediately.
