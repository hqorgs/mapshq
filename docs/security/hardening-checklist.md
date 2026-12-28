# Production Box Security Hardening Checklist (`#97`)

Every item below carries the exact command used to verify it on the production host and is recorded with date and evidence before public launch.

## Network & Edge Access

- [ ] **No password SSH; key-only / SSM access:** verify `/etc/ssh/sshd_config` (`PasswordAuthentication no`, `PermitRootLogin no`) and SSH deploy key scope (`mapshq-deploy@github-actions`).
  - Verify: `sudo sshd -T | grep -E 'passwordauthentication|permitrootlogin'`
- [ ] **Only ports 80 and 443 reachable externally:** confirm with external scan that Typesense (`8108`), Postgres (`5432`), Redis (`6379`), Bun app ports (`3000`, `3008`), and the routing engine (`8002`) are closed to the public internet.
  - Verify: `nmap -Pn -p 22,80,443,3000,3008,5432,6379,8002,8108 <host-ip>`
- [ ] **Origin lockdown via Cloudflare `X-Origin-Verify` (#93):** confirm direct-to-origin HTTPS requests without `CDN_ORIGIN_SECRET` are rejected (`403` / closed).
  - Verify: `curl -sk -m 8 -o /dev/null -w '%{http_code}\n' --resolve mapshq.org:443:<host-ip> https://mapshq.org/`
- [ ] **WAF configured (`config/security.ts`, `docs/operations/waf.md`, #66):** detection soak completed before switching to blocking mode; per-route `.maxBodySize()` enforced on `/v1/verify` (16 KiB) and `/v1/batch` (16 MiB).

## Host, Storage & Services

- [ ] **Internal services bound to localhost with authentication:** Typesense (`127.0.0.1:8108`), PostgreSQL (`127.0.0.1:5432`), and Redis (`127.0.0.1:6379`) listen on loopback only and require auth.
  - Verify: `ss -tlnp | grep -E '3000|3008|5432|6379|8002|8108'`
- [x] **IMDSv2 required:** a metadata request without a token is refused.
  - Verify, on the host: `curl -s -o /dev/null -w '%{http_code}\n' http://169.254.169.254/latest/meta-data/` answers `401`.
- [ ] **EBS volumes encrypted (AWS hosts):** confirm `Encrypted=true` on the root and `/data` volumes.
  - Verify: `aws ec2 describe-instances --instance-ids <id> --query 'Reservations[0].Instances[0].{Imds:MetadataOptions.HttpTokens,Volumes:BlockDeviceMappings[*].Ebs.VolumeId}'`
- [x] **Unattended security updates enabled:** `unattended-upgrades` active for security patches.
  - Verify: `systemctl is-active unattended-upgrades`
- [x] **Secrets encrypted at rest & root-only runtime env:** `.env.production` holds only `encrypted:` secret values (enforced by CI via `scripts/check-plaintext-secrets.ts`, #94); no secrets appear in `ps aux` command lines; runtime env files are `0600` owned by root/service user.
  - Verify: `stat -c '%a %U:%G %n' /var/www/mapshq-*/.env*` and `ps aux | grep -E 'TYPESENSE|STRIPE|DB_PASSWORD'`

## Application & Repository Controls

- [x] **Security headers, CSRF and CORS:** every kind of answer carries the security headers, the framework's own 404, 405 and health answers included (`tests/feature/security/headers.test.ts`); unmatched routes send no CORS policy (`tests/feature/security/cors.test.ts`); session routes refuse a request without a CSRF token (the auth and settings feature tests).
- [x] **Vulnerability disclosure policy published:** [SECURITY.md](../../SECURITY.md) committed at repository root.
- [x] **CI plaintext-secret guard:** `scripts/check-plaintext-secrets.ts` runs on every push/PR in `.github/workflows/ci.yml` (#94).
- [x] **CI dependency vulnerability audit:** `bun audit --audit-level=critical` runs in `.github/workflows/ci.yml`.
- [x] **Query privacy & log scrubbing:** `/v1` logs redact raw query text via keyed hashes (`docs/operations/logging.md`, #102) and never log API keys or full IP addresses (`docs/privacy/data-inventory.md`, #112).
- [ ] **Encrypted backups & timed restore drill (#95):** daily Postgres + config snapshots to encrypted S3 bucket verified with a timed restore drill.

## Verification Log

| Date | Reviewer | Host / Commit | Result |
|---|---|---|---|
| 2026-12-23 | Claude, for Chris | Production, f4327b6 | Partial pass, see below |

### 2026-12-23

Read-only checks on the host, and a connection test from outside AWS and Cloudflare.

| Check | Seen |
|---|---|
| Reaching the site around Cloudflare | HTTPS does not answer, and neither do the app and data store ports |
| Password sign-in over SSH | Off, and so is keyboard-interactive |
| Typesense, PostgreSQL, Redis | Loopback only |
| Instance metadata without a token | 401 |
| Security updates | `unattended-upgrades` enabled, daily |
| Runtime `.env` files | `600 root:root` |
| Secrets in process arguments | None |

Lines without a tick are not signed off yet.
