# MapsHQ Standard Security Questionnaire Answers (`#201`)

- **Encryption in transit:** TLS 1.2+ enforced across all public endpoints via Cloudflare; origin-secret header validated on origin.
- **Encryption at rest:** AES-256 encryption on AWS EBS volumes, S3 backups, and R2 tile/asset buckets.
- **Authentication:** Password + Passkey/TOTP 2FA (team-enforceable) and Enterprise SAML 2.0 / OIDC SSO with DNS domain verification.
- **Data residency:** Global (us-east-1) default; EU-only pinning (`eu.api.mapshq.org`, eu-central-1) available on Business plans.
- **Query privacy:** Raw search queries are never persisted in request logs or analytics payloads.
- **Certifications:** GDPR DPA available; SOC 2 Type II and ISO 27001 are planned and NOT currently held.
- **Vulnerability disclosure:** `mailto:security@mapshq.org` (`/.well-known/security.txt`).
