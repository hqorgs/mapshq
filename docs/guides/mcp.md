# MCP server for AI agents

MapsHQ has a Model Context Protocol (MCP) server, so an AI agent can look addresses up itself. It
answers with the same results as the API and is billed the same way.

## Connect to the hosted server

Connect any MCP client that supports Streamable HTTP directly to `https://api.mapshq.org/v1/mcp`
with your MapsHQ API key (`X-MapsHQ-Key`):

```json
{
  "mcpServers": {
    "mapshq": {
      "url": "https://api.mapshq.org/v1/mcp",
      "headers": {
        "X-MapsHQ-Key": "mapshq_sk_your_key"
      }
    }
  }
}
```

The `@mapshq/mcp` package, which runs the same tools on your own machine, is not on npm yet. Use the
hosted server until it is.

## Tools

| Tool | What it does | Key scope |
|---|---|---|
| `geocode` | Finds an address or place written as free text | `geocode` |
| `suggest_addresses` | Suggests addresses for the start of one | `geocode` |
| `retrieve_place` | Returns the full record of a result's id | `geocode` |
| `reverse_geocode` | Names the nearest address or place to a point | `geocode` |
| `bulk_geocode` | Up to 50 lookups, forward or reverse, in one call | `geocode` |
| `verify_address` | Checks and corrects a postal address | `verify`, secret key |
| `bulk_verify` | Checks up to 50 postal addresses in one call | `verify`, secret key |
| `directions` | Driving, walking or cycling directions | `routing` |
| `isochrone` | The area reachable within a time or distance | `routing` |
| `elevation` | Ground elevation at one or more points | `routing` |
| `lookup_timezone` | The time zone at a point | `geocode` |
| `lookup_boundaries` | The country, region and locality around a point | `geocode` |
| `ip_geolocate` | Roughly where an IP address is | `geocode`, paid plans |

Connecting needs the `geocode` scope. A tool the key has no scope for answers with an error that names
the scope.
