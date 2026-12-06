# MapsHQ

Address typeahead, geocoding and maps APIs for North America and Europe, built on open data and
[Stacks](https://stacksjs.com). MapsHQ is one of the Stacks HQ apps, alongside BugHQ, LogHQ,
AnalyticsHQ, CommsHQ and StatusHQ.

The whole plan is tracked as issues in this repository, one epic per milestone:

| Milestone | Epic |
|---|---|
| 0 Foundations | #204 |
| 1 Data pipeline | #205 |
| 2 Search core | #206 |
| 3 Accounts, keys, billing | #207 |
| 4 Infrastructure | #208 |
| 5 HQ integration and operations | #209 |
| 6 Web UIs | #210 |
| 7 Native apps | #211 |
| 8 Geocoding depth | #212 |
| 9 Maps platform | #213 |
| 10 Routing and navigation | #214 |
| 11 Data platform | #215 |
| 12 SDKs and ecosystem | #216 |
| 13 Enterprise | #217 |

See `DEPLOY.md` for how it runs and `AGENTS.md` for the working rules.

## Getting started

```bash
bun install
./buddy migrate
./buddy seed --only-seeders DataSourceSeeder --skip-models
./buddy maps:sample --load
./buddy dev
```

That ends with `/v1/suggest` answering from a small real release (Paris 8e); see
`docs/development.md`. `./buddy doctor` checks your setup if anything does not start.

## Everyday commands

| Command | What it does |
|---|---|
| `./buddy dev` | Start the development servers |
| `./buddy migrate` | Apply pending database migrations |
| `./buddy test` | Run the test suite |
| `./buddy typecheck` | Type check `app/`, `config/`, `resources/` and `routes/` |
| `./buddy lint` | Lint, and `./buddy lint:fix` to fix what can be fixed |
| `./buddy upgrade` | Move to the latest Stacks release |
| `./buddy list` | Every other command |

## Where things live

- `app/`, `resources/`, `routes/`, `database/`: your application.
- `config/`: every setting, one typed file per subsystem. System dependencies
  are declared in `config/deps.ts`, and `deps.yaml` is generated from it.
- `storage/framework/defaults`: the framework's default models, actions, views
  and routes. It is a gitignored link to `node_modules/@stacksjs/defaults`, so
  it upgrades with the `stacks` dependency. Override any default by creating the
  same path under `app/` or `resources/`, or run `./buddy publish:defaults` to
  commit a copy of the whole tree instead.

Read more at [stacksjs.com/docs](https://stacksjs.com/docs).

## License

MapsHQ is released under the [MIT License](LICENSE.md).
