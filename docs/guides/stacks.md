# Adopting MapsHQ in a Stacks App (`#195`)

Any Stacks application can switch its geocoding driver to MapsHQ through configuration alone:

1. Connect your app to MapsHQ:
   ```bash
   ./buddy hq:connect mapshq
   ```
   This provisions project keys and writes `MAPSHQ_KEY`, `MAPSHQ_READ_KEY`, `MAPSHQ_PROJECT_ID`, and `MAPSHQ_URL` to `.env`.

2. Select the `mapshq` driver in `config/maps.ts`:
   ```ts
   export default {
     driver: 'mapshq',
     key: env.MAPSHQ_KEY,
     baseUrl: env.MAPSHQ_URL || 'https://api.mapshq.org',
   }
   ```

3. Forward geocoding, reverse geocoding, autocomplete, address verification, and commerce shipping geocoders automatically route through MapsHQ with usage visible in the HQ dashboard under `mapshq`.
