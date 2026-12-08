# MapsHQ Examples (`#194`)

Runnable examples for common MapsHQ integrations. Every example reads `MAPSHQ_KEY`
from the environment and uses `@mapshq/sdk` or the hosted MapsHQ drop-in widget.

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
Add a folder under `examples/<name>/` with a `README.md` and self-contained entrypoint
reading `MAPSHQ_KEY`, and verify `bun test tests/feature/sdk-cli-mcp.test.ts` passes.
