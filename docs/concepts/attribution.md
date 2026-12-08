# Attribution

MapsHQ's data comes from open sources: national address registers, OpenAddresses, Overture and
others. Their licences ask for credit. Two things make that easy:

- **Every result** names its source in `properties.source`, such as `us-nad` (the US National Address Database).
- **Every response** includes an `attribution` line naming the sources of its results. Show it
  wherever you show the results, for example under an autocomplete dropdown.

`GET /v1/attribution` returns the credit lines for every source in the current data release.
`?format=text` returns them as one line, ready to display. The call is free.

On the Free plan, results must be shown with MapsHQ attribution. Pro and Business remove the MapsHQ
badge, but the data sources' credit lines still apply.

If you store results permanently, use `permanent=true` (Pro and Business). It answers only from
sources whose licences allow storage, and bills on its own meter. See
[permanent geocoding](../api/permanent.md).
