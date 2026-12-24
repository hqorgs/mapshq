# Plain HTML address autocomplete (#120, #131)

Add address autocomplete to a form with one `<script>` tag and no build step.

## Example

This is [`examples/html-form/index.html`](../../examples/html-form/index.html).

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MapsHQ Plain HTML Address Form</title>
</head>
<body>
  <form>
    <label for="address">Street address</label>
    <input
      id="address"
      name="address"
      data-mapshq-autocomplete
      data-countries="US,CA,GB"
      data-field-line1="#address"
      data-field-city="#city"
      data-field-region="#region"
      data-field-postcode="#postcode"
      data-field-country="#country"
    />
    <label for="city">City</label>
    <input id="city" name="city" />
    <label for="region">State or region</label>
    <input id="region" name="region" />
    <label for="postcode">Postcode</label>
    <input id="postcode" name="postcode" />
    <label for="country">Country</label>
    <input id="country" name="country" />
  </form>
  <script src="https://api.mapshq.org/v1/autocomplete.js" data-key="mapshq_pk_your_publishable_key" defer></script>
</body>
</html>
```

Or let the script make the input:

```html
<mapshq-autocomplete data-key="mapshq_pk_your_publishable_key" data-countries="US" name="address"></mapshq-autocomplete>
```

## Attributes

On the `<script>`, or on one input to override it:

| Attribute | Description |
|---|---|
| `data-key` | Publishable key (`mapshq_pk_...`) that allows your site's origin. Without one, the free hourly allowance applies |
| `data-base-url` | Another API address, for testing |

On the input or `<mapshq-autocomplete>`:

| Attribute | Description |
|---|---|
| `data-mapshq-autocomplete` | Turns an `<input>` into an address search |
| `data-countries` | Only these countries, comma separated (ISO 3166-1 alpha-2) |
| `data-language` | Language of the names, such as `de` |
| `data-min-length` | Characters before it searches; 2 by default |
| `data-placeholder` | Placeholder text |
| `data-field-line1`, `data-field-line2`, `data-field-city`, `data-field-region`, `data-field-postcode`, `data-field-country` | Selector of the field to fill with that part of the chosen address |
| `data-field-lat`, `data-field-lng` | Selector of the field to fill with the coordinates |

## Styling

The script adds the suggestion list's styles, light or dark with the visitor's system. Set any of these
in your own CSS to change them:

```css
:root {
  --tsmap-ac-bg: #fff;
  --tsmap-ac-fg: #1f2328;
  --tsmap-ac-muted: #656d76;
  --tsmap-ac-border: #d1d9e0;
  --tsmap-ac-active: #ddf4ff;
  --tsmap-ac-radius: 8px;
}
```

If your page has a Content Security Policy without `'unsafe-inline'` styles, give the `<script>` the
page's `nonce`: the script passes it on.

## Events

Both bubble from the input (or the element):

| Event | `event.detail` |
|---|---|
| `mapshq:select` | `{ result }`: the chosen address, with `text`, `center` and `properties` |
| `mapshq:ratelimit` | `{ detail, signupUrl, upgradeUrl, retryAfter? }`: the keyless allowance is used up |
