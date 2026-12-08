#!/usr/bin/env sh
# Quickstart (docs/quickstart.md): suggestions for a partial address, from a terminal.
# Run by tests/docs/examples.test.ts against the local API.
# Use a secret key from a server or terminal; publishable keys only answer the origins they list.

# #region suggest
curl -sG "https://api.mapshq.org/v1/suggest" \
  -H "X-MapsHQ-Key: $MAPSHQ_KEY" \
  --data-urlencode "q=1600 pennsylvania" \
  --data-urlencode "countries=US"
# #endregion suggest
