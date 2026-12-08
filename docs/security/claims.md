# Security Claims-to-Evidence Checklist (`#201`)

| Published Claim (`/security`) | Implementing Code / Runbook Evidence |
|---|---|
| API keys stored only as SHA-256 digests | `app/Support/apiKeys.ts`, `@stacksjs/auth` |
| Secret keys refused in URL query strings on `/v1` | `app/Middleware/RequireMapsKey.ts` |
| Zero raw query text stored in logs | `app/Support/privacy.ts` (keyed hash + shape only), `docs/privacy/data-inventory.md` |
| Automated retention pruning | `app/Scheduler.ts` (`PruneAuditLogJob`, `PruneBatchJobsJob`, `PruneWebhookDeliveriesJob`, `PruneGeofenceStateJob`, `PruneExportsJob`, `PruneExtractsJob`) |
| Team RBAC, 2FA, and Enterprise SSO | `config/mapshq.ts` (`teamPermissions`), `app/Middleware/RequireTwoFactor.ts`, `app/Actions/Auth/SsoAction.ts` |
| EU residency enforcement | `app/Middleware/EnforceRegion.ts` (`region_mismatch` refusal) |
| Production hardening & backup restore drills | `docs/security/` hardening checklist (`#97`) & backup restore drill (`#95`) |
| No unheld certifications claimed | `/security` explicitly states SOC 2 Type II and ISO 27001 are not yet held |
