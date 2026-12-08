# Request filtering for `api.mapshq.org`

The web application firewall, the per-route limits and how to switch the WAF to blocking are in
[docs/operations/waf.md](../operations/waf.md) (#66).

The numbers in force, so any edge rule added later (Cloudflare, #93) matches the app and never
refuses what it accepts:

| What | Limit | Where it is set |
|---|---|---|
| `POST /v1/verify` body | 16 KiB | `config/mapshq.ts` → `verify.maxBodyBytes` |
| `POST /v1/batch` body | 16 MiB | `config/mapshq.ts` → `batch.maxBodyBytes` |
| Bodies the WAF inspects | 16 MiB, the largest any route takes | `config/security.ts` → `waf.maxBodyBytes` |
| `q` | 200 characters | `config/mapshq.ts` → `suggest.maxLength` |
| Refused key attempts from one address | 30 a minute | `config/mapshq.ts` → `keys.refusedPerMinute` |
| Methods | GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE; each route only its own | `config/security.ts` → `waf.allowedMethods`, and the routes |

No Cloudflare WAF or rate-limit rules are configured yet. They are part of the Cloudflare proxy work
(#93), together with the origin secret that rejects requests sent straight to the box.
