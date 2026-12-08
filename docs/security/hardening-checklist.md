# Production Box Security Hardening Checklist (`#97`)

- [ ] SSH password authentication disabled; key-only or AWS SSM Session Manager access.
- [ ] Security group restricts HTTP/HTTPS origin ingress exclusively to Cloudflare IP ranges + valid `X-MapsHQ-Origin-Secret` header (`#93`).
- [ ] Typesense (`8108`) and Valhalla (`8002`) bound to `127.0.0.1` / private VPC subnet only; never exposed publicly.
- [ ] Automatic unattended security upgrades enabled on Ubuntu/Amazon Linux host.
- [ ] `.env.production` encrypted at rest with least-privilege IAM deploy role (`#88`, `#94`); no root AWS credentials on host.
- [ ] Dedicated non-root `mapshq` service user with read-only permissions on `storage/maps/current/`.
- [ ] Daily encrypted SQLite + config snapshots to versioned S3 backup bucket (`#95`) with quarterly restore drill.
- [ ] Log transport strips raw query text, API keys, and full IP addresses before shipping (`docs/privacy/data-inventory.md`).
