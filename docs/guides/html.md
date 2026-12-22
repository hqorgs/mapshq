# Plain HTML drop-in autocomplete (#120, #131)

Add address autocomplete to any plain HTML form with one `<script>` tag and zero build tooling.

## Example HTML form

See the full runnable example at [`examples/html-form/index.html`](../../examples/html-form/index.html).

```html
<form>
  <label for="street">Street address</label>
  <input
    id="street"
    name="street"
    data-mapshq-autocomplete
    data-mapshq-countries="US,CA,GB,FR,DE"
    autocomplete="street-address"
  />
  <input name="city" data-mapshq-field="locality" />
  <input name="postcode" data-mapshq-field="postcode" />
  <input name="country" data-mapshq-field="country" />
</form>

<script
  src="https://mapshq.org/js/autocomplete.js"
  data-mapshq-key="mapshq_pk_your_publishable_key"
  defer
></script>
```

## Attributes & events

| Attribute / event | Description |
|---|---|
| `data-mapshq-key` | Publishable key (`mapshq_pk_*`) restricted to your site's origin |
| `data-mapshq-autocomplete` | Marks the `<input>` to enhance with typeahead |
| `data-mapshq-countries` | Optional comma-separated ISO-2 country filter |
| `data-mapshq-field` | Auto-fills sibling fields (`street`, `locality`, `region`, `postcode`, `country`) on selection |
| `mapshq:select` | Custom event dispatched on the input with `event.detail` containing the retrieved `GeocodingResult` |
