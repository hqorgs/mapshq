# Publishable and secret keys

Every `/v1` request carries a key in the `X-MapsHQ-Key` header. Keys belong to a project, and you
create them in [Dashboard → API keys](https://mapshq.org/dashboard/keys).

| | Publishable `mapshq_pk_…` | Secret `mapshq_sk_…` |
|---|---|---|
| Where | Browsers and mobile apps | Servers, scripts, CI |
| Restriction | Must list the origins it answers (`https://shop.example.com`, `https://*.example.com`) | Optionally limited to IP addresses or CIDR ranges |
| Scopes | `geocode`, `tiles` | Any: `geocode`, `verify`, `batch`, `tiles`, `usage:read`, `debug` |
| Safe in page source | Yes: other sites can't use it | No: anyone who has it can spend your allowance |

Rules MapsHQ enforces:

- A secret key sent by a browser is refused (`secret_key_in_browser`), and so is one in a query
  string (`secret_key_in_url`). If that happens, rotate the key.
- A publishable key used from a page on another origin is refused (`origin_not_allowed`).
- A key is shown in full once, when it is created or rotated. MapsHQ keeps only a hash and a hint.
- **Rotating** issues a new key with the same rules. The old one keeps working for a grace period,
  so you can deploy the new one first. **Revoking** stops a key within about 30 seconds.

The full reference is [API keys](../api/api-keys.md).
