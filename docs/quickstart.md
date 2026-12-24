# Quickstart

From signing up to an address field that suggests as people type, in about five minutes. Every
snippet on this page is a file the test suite runs against the API, so what you copy is what was
tested.

## 1. Create an account

Sign up at [mapshq.org/register](https://mapshq.org/register). Your account starts on the Free plan
with a project ready for keys. No card is needed.

Open the link we email you to confirm your address: keys can be created once it is confirmed.

## 2. Create keys

Open [Dashboard → API keys](https://mapshq.org/dashboard/keys) and create two:

- A **secret key** (`mapshq_sk_…`) for trying the API from your terminal. Keep it on servers only.
- A **publishable key** (`mapshq_pk_…`) for the browser. Add your site's origin, such as
  `https://shop.example.com`, and `http://localhost:3000` while you develop. A publishable key only
  answers pages on the origins it lists, which is why it is safe in page source.

Each key is shown once, when you create it. [Which key goes where](./concepts/keys.md) explains the
difference.

## 3. Make a request

With the secret key in `MAPSHQ_KEY`:

<<< @/examples/quickstart/suggest.sh#suggest

The answer is a list of results, best first. A result whose house number was found carries
`properties.confidence: "rooftop"` and the point of that address:

```json
{
  "results": [
    {
      "id": "mhq:address:1001:1600",
      "text": "1600 Pennsylvania Avenue NW, Washington, DC 20500",
      "placeType": "address",
      "center": { "lat": 38.8977, "lng": -77.0365 },
      "properties": { "confidence": "rooftop", "house_number": "1600", "street": "Pennsylvania Avenue NW", "city": "Washington", "postcode": "20500", "country_code": "us" }
    }
  ],
  "attribution": "…"
}
```

## 4. Add suggestions to a form

In the browser, ts-maps' `AddressAutocomplete` turns a plain `<input>` into an address field. It
calls `/v1/suggest` as people type and `/v1/retrieve` when they pick one, sharing a session token,
so a whole address costs [one session](./concepts/sessions.md).

```sh
bun add ts-maps
```

```html
<input id="address" autocomplete="off" placeholder="Start typing an address">
```

<<< @/examples/quickstart/autocomplete.ts#widget

Call `attachAddressAutocomplete('#address', 'mapshq_pk_…')` once the page has loaded. The stylesheet
lays the suggestions out as a list under the field; set its `--tsmap-ac-*` variables, such as
`--tsmap-ac-bg` and `--tsmap-ac-radius`, to match your site. The same component exists for React,
Vue, Svelte, Solid, Nuxt and React Native, with the same props and events.

## Without ts-maps

Any HTTP client works. Give each address being typed its own `session_token`, send it with every
suggest, and end with a retrieve of the suggestion picked:

<<< @/examples/quickstart/suggest.ts#suggest

<<< @/examples/quickstart/suggest.ts#usage

## Next

- [Location bias](./concepts/bias.md): rank addresses near your user first
- [Errors](./api/errors.md): every error code, with its cause and fix
- [Rate limits and quotas](./limits.md)
