# MapsHQ Examples (`#194`)

Examples for common MapsHQ integrations, built on `@mapshq/sdk` or the hosted drop-in script.
Browser examples take a publishable key, the server ones a secret key in `MAPSHQ_SECRET_KEY`.

| Folder | Stack |
|---|---|
| `html-form/` | Plain HTML address form using the hosted autocomplete widget |
| `react/` | React address autocomplete component using `@mapshq/sdk` |
| `vue/` | Vue 3 address autocomplete using `@mapshq/sdk` |
| `svelte/` | Svelte address autocomplete using `@mapshq/sdk` |
| `solid/` | SolidJS address autocomplete using `@mapshq/sdk` |
| `nuxt/` | Nuxt composable using `@mapshq/sdk` |
| `stx/` | Stacks `.stx` reactive template using `@mapshq/sdk` |
| `react-native/` | React Native address input using `@mapshq/sdk` |
| `bun-server/` | Bun server-side geocode, reverse, and verify script |
| `batch-csv/` | Batch CSV geocoding script using `client.batchCreate` |
| `mapshq.postman_collection.json` | OpenAPI-derived importable request collection |

## Contributing an Example
Add a folder under `examples/<name>/`. If a guide in `docs/guides/` shows it, the guide carries the
file word for word. Run `bun run typecheck:packages` and `bun test tests/unit/examples.test.ts`.
