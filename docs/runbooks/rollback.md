# Runbook: roll back a deploy or an index release (#111)

Use when errors or latency started with a change: a code deploy, or a new index release going
live. Find out which changed last before rolling anything back:

```bash
gh run list -R hqorgs/mapshq -w deploy.yml -L 5     # recent deploys
cat /data/maps/current.json                          # the live index release and when it went live
```

## Code deploy

Every deploy keeps the previous releases of each site on the host. `buddy deploy:rollback`
switches a site back to one of them and restarts it; nothing is rebuilt.

```bash
./buddy deploy:rollback --all --dry-run       # which release each site would go back to
./buddy deploy:rollback --all                 # every site back to its previous release
./buddy deploy:rollback api --to <release>    # one site, to a named release
```

Run it from a checkout with the production keys (`.env.keys`), as for a deploy (`DEPLOY.md`).
A deploy whose health check fails after the switch is rolled back automatically; this is for a
problem that showed up later.

- **Migrations are not undone.** If the bad deploy ran a migration, check that the previous code
  works with the new schema before rolling back. A migration that only adds tables or columns
  leaves it working; one that renames or drops something does not.
- **What moves.** Docs, main and api, with main's queue workers and scheduler. The dashboard is a site
  of its own and stays where it is. In the drill of 2026-12-25 all three took 21 s, one site 8 s.
- **Stop the next deploy.** Every push to `main` deploys. Revert the bad commit on `main` (a new
  commit, `git revert`), or the next deploy brings it back.

## Index release

On the host, from `/var/www/mapshq-main/current`:

```bash
sudo ./buddy maps:rollback
```

The pointer remembers the release the live one replaced. A release that has served before is let
back in even when it misses queries pinned since (`tests/golden`); the log names them. That release stays loaded in Typesense
for `release.keepPreviousHours` (24) after the swap, so rolling back within that time loads nothing.
**Allow three minutes:** the command first checks the release's 18 GB of files against their
checksums (100 to 140 s), then asks the canary queries (30 s), and the live release goes on serving
meanwhile. The switch itself takes about a second, Tier 1 and Tier 2 together. Measured in the
drill of 2026-12-25, twice, with searches arriving: 173 s and 130 s. A file that no longer matches is
fetched again, 7 minutes for the largest. After 24 hours, `maps:rollback` loads it again from `/data/maps/releases/<id>` (fetching it from the
bucket, which keeps the last three releases, if it is gone), which takes as long as a publish.

Either way it runs the canary before switching, waits for the API to report the release
(`/api/health/data`), and marks the bad build `rolled_back` on `/admin/builds`.

To go to a release other than the previous one, publish it:
`sudo ./buddy maps:publish --release <id>`.

## After

Note the bad change and the rollback in the incident, open an issue for the fix, and make sure
the alert resolved (`docs/operations/slo.md`).
