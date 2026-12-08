# Address corrections (`POST /v1/feedback`)

Report a misplaced coordinate, wrong address details, a missing address, or an address that should
not exist (#152).

## Request

```http
POST /v1/feedback
X-MapsHQ-Key: <key>
Content-Type: application/json
```

```json
{
  "kind": "wrong_position",
  "feature_id": "mhq:address:12345:10",
  "country": "US",
  "current": { "lat": 38.8977, "lng": -77.0365 },
  "proposed": {
    "lat": 38.8979,
    "lng": -77.0361,
    "house_number": "10",
    "street": "Pennsylvania Avenue NW",
    "city": "Washington",
    "region": "DC",
    "postcode": "20500"
  },
  "note": "Pin sits on the rear alley instead of the main entrance",
  "contact_email": "ops@example.com"
}
```

- `kind`: `wrong_position`, `wrong_details`, `missing`, or `should_not_exist`.
- Submissions are reviewed by MapsHQ staff in the moderation queue. Accepted corrections are
  exported as the highest-priority `mapshq-corrections` overlay and appear in the next scheduled
  index build (monthly, or sooner for urgent fixes).
- If `contact_email` is supplied, the reporter receives a notification once a decision is recorded.
- Submissions are rate-limited per API key; repeated identical submissions are throttled and
  flagged for review.
- By submitting a correction, you grant MapsHQ the licence stated in the
  [Terms of Service](/legal/terms#ip) to merge and distribute accepted corrections to all customers.
