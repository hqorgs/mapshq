# Switching the Tier 1 engine (Typesense ⇄ SQLite)

The API serves Tier 1 from one engine: `SERVING_ENGINE` in `config/cloud.ts` sets `MAPS_ENGINE`
for the API, the worker and the EU replica. `sqlite` reads `tier1-<release>.sqlite` from
`MAPS_SQLITE_DIR` (`/data/maps/tier1`) through the page cache, with no engine process. It gives
the same answers as Typesense, about 0.65 GiB of memory against 4.3 GiB, and gate latency of
p50 1 ms / p95 10 ms against 6 / 97 ms. The measurements are in hqorgs/mapshq#224.

The switch is a deploy. Before it, the release the pointer names must already be in the new
engine, because an API process that starts on an engine without that release serves nothing.
Until the deploy, the processes on the old engine are unaffected.

## Typesense → SQLite

1. **Put the live release into SQLite on the host.** Run this as the deploy user in the app
   directory:

   ```bash
   MAPS_ENGINE=sqlite MAPS_SQLITE_DIR=/data/maps/tier1 ./buddy maps:publish --release <live release>
   ```

   - **If the release carries `tier1-<release>.sqlite`** (every build since `MAPS_SQLITE_ARTIFACT`
     was turned on for the builder): the file is fetched and checked against the manifest. It is
     then hard-linked into `/data/maps/tier1`, which takes seconds.
   - **If it doesn't:** the documents are imported into a new file. On the launch countries that
     takes about 34 minutes and one core, with a 2.9 GiB peak in that process.
   - Either way, the canary runs against the SQLite copy and the pointer is written again for the
     same release. The Typesense processes keep serving it, so nothing changes for traffic.

   The command fails if the canary fails, and nothing moves.
2. **Check the file:** `ls -l /data/maps/tier1/` should show `tier1-<live release>.sqlite`.
3. **Deploy with `SERVING_ENGINE = 'sqlite'`** (one line in `config/cloud.ts`, a commit to `main`).
   The new processes activate the pointer's release from `/data/maps/tier1` on their first request
   or readiness probe.
4. **Verify:**
   - `GET https://api.mapshq.org/api/health/data` names the live release, with `serving` empty.
   - `/api/health/ready` is 200.
   - A few `/v1/suggest` calls answer. `X-MapsHQ-Degraded` must be absent.
   - The nightly load test (`load.yml`) runs against the new engine the next night, or now through
     `workflow_dispatch`.
5. **Keep Typesense running for a day.** It still holds the release, so going back is one deploy.
   After that, its memory can be returned. Typesense is still `managedServices.typesense` in
   `config/cloud.ts`; removing it is a separate change.

## SQLite → Typesense (going back)

Typesense still holds the release it served before the switch. If the pointer has not moved since:

1. Deploy with `SERVING_ENGINE = 'typesense'`.
2. Verify as above.

If a release was published while on SQLite, load it into Typesense first, then deploy:

```bash
MAPS_ENGINE=typesense ./buddy maps:publish --release <live release>
```

That import needs Typesense's memory for two releases (hqorgs/mapshq#41).

## Publishing while on SQLite

`maps:publish` and `maps:rollback` work as before (docs/runbooks/rollback.md):

- **A new release:** its `tier1-<release>.sqlite` is adopted, so the publish costs disk (one more
  file, hard-linked to the release directory) and no import memory.
- **Rollback:** the previous release stays in `/data/maps/tier1` for `release.keepPreviousHours`,
  so a rollback within that window is a pointer change.
- **Dropping a release** deletes its file.
