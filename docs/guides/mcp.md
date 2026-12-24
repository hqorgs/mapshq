# MapsHQ MCP Server for AI Agents (`#189`)

MapsHQ provides a Model Context Protocol (MCP) server exposing four geocoding tools:
`geocode`, `reverse_geocode`, `verify_address`, and `suggest_addresses`.

## Hosted HTTP Endpoint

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

## Local Stdio Server

```json
{
  "mcpServers": {
    "mapshq": {
      "command": "npx",
      "args": ["-y", "@mapshq/mcp"],
      "env": {
        "MAPSHQ_KEY": "mapshq_sk_your_key"
      }
    }
  }
}
```
