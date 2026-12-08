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
./buddy deploy:rollback --all                 # main and api back to their previous release
./buddy deploy:rollback api --to <release>    # one site, to a named release
```

Run it from a checkout with the production keys (`.env.keys`), as for a deploy (`DEPLOY.md`).
A deploy whose health check fails after the switch is rolled back automatically; this is for a
problem that showed up later.

- **Migrations are not undone.** If the bad deploy ran a migration, check that the previous code
  works with the new schema before rolling back. A migration that only adds tables or columns
  leaves it working; one that renames or drops something does not.
- **Stop the next deploy.** Every push to `main` deploys. Revert the bad commit on `main` (a new
  commit, `git revert`), or the next deploy brings it back.

## Index release

The previous published build is the rollback target (`previousPublishedBuild()`, shown on
`/admin/builds`). Its files must still be on the host under `/data/maps/releases/<id>`; the
bucket keeps the last three releases if they are not.

```bash
ls /data/maps/releases
./buddy maps:load --release <previous-id>
```

`maps:load` checks every file against the release manifest, imports the release into Typesense,
then writes the pointer that the API serves from.

Until the serving-side swap is finished (#41), two things are manual:

- **Restart the API afterwards** (`sudo systemctl restart 'mapshq-api@*'`, and `main`). A running
  process keeps serving the release it started with; it does not notice the new pointer.
- **A release Typesense still holds is refused** ("Release … already exists"). Old releases are
  not dropped from Typesense when a new one goes live. Until #41 makes `maps:load` reuse a kept
  release, delete that collection first: `./buddy search:status` lists them (`streets_<release>`),
  and Typesense's `DELETE /collections/<name>` with the admin key removes one. Never the live one.

Importing a release holds both releases in Typesense's memory until the old one is dropped.
Check its headroom first ([memory](memory.md)).

## After

Note the bad change and the rollback in the incident, open an issue for the fix, and make sure
the alert resolved (`docs/operations/slo.md`).
