# Cloudflare WAF & Rate-Limit Rules for `api.mapshq.org` (`#66`)

1. **Missing/Malformed Key Flood**: Rate-limit IP addresses returning ≥ 60 `401`/`403` responses per minute on `/v1/*` for 10 minutes (mirrors `config.mapshq.keys.refusedPerMinute`).
2. **Oversized Payload Block**: Block `POST /v1/verify`, `/v1/directions`, `/v1/matrix`, `/v1/match` with `Content-Length > 1048576` (1 MB); allow up to 25 MB on `/v1/batch` and `/v1/datasets/*/import`.
3. **Origin Secret Enforcement**: Drop direct-to-origin requests missing `X-MapsHQ-Origin-Secret` at Nginx/Caddy (`#93`).
4. **Managed Rulesets**: Enable Cloudflare Managed Ruleset + OWASP Core Ruleset in Block mode on `/api/*` and `/v1/*` (excluding benign address query strings on `q=`).
5. **Bot & Scraper Challenge**: Apply Managed Challenge to `/login`, `/register`, and `/api/auth/*` on elevated threat score while keeping `/v1/*` API traffic challenge-free for programmatic clients.
