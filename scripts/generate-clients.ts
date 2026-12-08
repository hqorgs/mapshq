#!/usr/bin/env bun
/**
 * Generate multi-language SDK clients (Python, Go, PHP, Ruby — #187) and the
 * importable OpenAPI Postman request collection (#194) from
 * `docs/openapi/v1.skeleton.json`.
 *
 * Pass `--check` in CI to fail on uncommitted drift.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const SPEC_PATH = join(ROOT, 'docs/openapi/v1.skeleton.json')
const specRaw = readFileSync(SPEC_PATH, 'utf8')
const spec = JSON.parse(specRaw) as {
  info?: { title?: string, version?: string }
  paths?: Record<string, Record<string, { summary?: string, description?: string }>>
}
const specHash = createHash('sha256').update(specRaw).digest('hex').slice(0, 12)
const apiVersion = spec.info?.version ?? '1.0.0'

const files: Array<{ rel: string, content: string }> = [
  {
    rel: 'clients/python/mapshq/client.py',
    content: `# Generated from docs/openapi/v1.skeleton.json (v${apiVersion}, sha:${specHash})
from __future__ import annotations
import json, urllib.parse, urllib.request, uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional


class MapsHQError(Exception):
    def __init__(self, status: int, code: str, detail: str, param: Optional[str] = None):
        super().__init__(detail or f"MapsHQ API error ({status})")
        self.status = status
        self.code = code
        self.detail = detail
        self.param = param


class MapsHQSession:
    def __init__(self, client: "MapsHQClient", token: Optional[str] = None):
        self._client = client
        self.token = token or str(uuid.uuid4())

    def suggest(self, q: str, **kwargs: Any) -> Dict[str, Any]:
        return self._client.suggest(q=q, session_token=self.token, **kwargs)

    def retrieve(self, feature_id: str, **kwargs: Any) -> Dict[str, Any]:
        res = self._client.retrieve(feature_id, session_token=self.token, **kwargs)
        self.token = str(uuid.uuid4())
        return res


class MapsHQClient:
    def __init__(self, key: str, base_url: str = "https://api.mapshq.org", timeout: float = 10.0):
        self.key = key
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def _request(self, method: str, path: str, params: Optional[Dict[str, Any]] = None, body: Any = None) -> Dict[str, Any]:
        query = ""
        if params:
            clean = {k: (",".join(v) if isinstance(v, list) else v) for k, v in params.items() if v is not None}
            if clean:
                query = "?" + urllib.parse.urlencode(clean)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"X-MapsHQ-Key": self.key, "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(f"{self.base_url}{path}{query}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            payload = {}
            try:
                payload = json.loads(e.read().decode("utf-8"))
            except Exception:
                pass
            raise MapsHQError(e.code, payload.get("code", "api_error"), payload.get("detail", str(e)), payload.get("param")) from e

    def session(self, token: Optional[str] = None) -> MapsHQSession:
        return MapsHQSession(self, token)

    def suggest(self, q: str, countries: Optional[List[str]] = None, limit: Optional[int] = None, session_token: Optional[str] = None) -> Dict[str, Any]:
        return self._request("GET", "/v1/suggest", {"q": q, "countries": countries, "limit": limit, "session_token": session_token})

    def retrieve(self, feature_id: str, session_token: Optional[str] = None) -> Dict[str, Any]:
        return self._request("GET", f"/v1/retrieve/{urllib.parse.quote(feature_id, safe='')}", {"session_token": session_token})

    def search(self, q: str, countries: Optional[List[str]] = None, limit: Optional[int] = None) -> Dict[str, Any]:
        return self._request("GET", "/v1/search", {"q": q, "countries": countries, "limit": limit})

    def reverse(self, lat: float, lng: float, radius: Optional[int] = None) -> Dict[str, Any]:
        return self._request("GET", "/v1/reverse", {"lat": lat, "lng": lng, "radius": radius})

    def verify(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/v1/verify", body=payload)

    def directions(self, waypoints: List[Dict[str, float]], profile: str = "driving", alternatives: bool = False) -> Dict[str, Any]:
        return self._request("POST", "/v1/directions", body={"waypoints": waypoints, "profile": profile, "alternatives": alternatives})

    def matrix(self, origins: List[Dict[str, float]], destinations: List[Dict[str, float]], profile: str = "driving", metric: str = "both") -> Dict[str, Any]:
        return self._request("POST", "/v1/matrix", body={"origins": origins, "destinations": destinations, "profile": profile, "metric": metric})

    def isochrone(self, lat: float, lng: float, contours: List[int], profile: str = "driving", contour_metric: str = "time") -> Dict[str, Any]:
        return self._request("GET", "/v1/isochrone", {"center": f"{lat},{lng}", "contours": ",".join(str(c) for c in contours), "profile": profile, "contourMetric": contour_metric})

    def elevation(self, points: List[Dict[str, float]]) -> Dict[str, Any]:
        return self._request("POST", "/v1/elevation", body={"points": points})

    def list_datasets(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/datasets")

    def evaluate_geofences(self, subject: str, lat: float, lng: float) -> Dict[str, Any]:
        return self._request("POST", "/v1/geofences/evaluate", body={"subject": subject, "lat": lat, "lng": lng})

    def usage(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/usage")
`,
  },
  {
    rel: 'clients/go/client.go',
    content: `// Generated from docs/openapi/v1.skeleton.json (v${apiVersion}, sha:${specHash})
package mapshq

import (
\t"bytes"
\t"context"
\t"encoding/json"
\t"fmt"
\t"net/http"
\t"net/url"
\t"strings"
)

type ProblemError struct {
\tStatus int    \`json:"status"\`
\tCode   string \`json:"code"\`
\tDetail string \`json:"detail"\`
\tParam  string \`json:"param,omitempty"\`
}

func (e *ProblemError) Error() string {
\treturn fmt.Sprintf("mapshq %d (%s): %s", e.Status, e.Code, e.Detail)
}

type Client struct {
\tKey        string
\tBaseURL    string
\tHTTPClient *http.Client
}

func NewClient(key string) *Client {
\treturn &Client{Key: key, BaseURL: "https://api.mapshq.org", HTTPClient: http.DefaultClient}
}

func (c *Client) do(ctx context.Context, method, path string, q url.Values, body any, out any) error {
\tu := strings.TrimRight(c.BaseURL, "/") + path
\tif len(q) > 0 {
\t\tu += "?" + q.Encode()
\t}
\tvar buf *bytes.Reader
\tif body != nil {
\t\tb, err := json.Marshal(body)
\t\tif err != nil {
\t\t\treturn err
\t\t}
\t\tbuf = bytes.NewReader(b)
\t} else {
\t\tbuf = bytes.NewReader(nil)
\t}
\treq, err := http.NewRequestWithContext(ctx, method, u, buf)
\tif err != nil {
\t\treturn err
\t}
\treq.Header.Set("X-MapsHQ-Key", c.Key)
\treq.Header.Set("Accept", "application/json")
\tif body != nil {
\t\treq.Header.Set("Content-Type", "application/json")
\t}
\tresp, err := c.HTTPClient.Do(req)
\tif err != nil {
\t\treturn err
\t}
\tdefer resp.Body.Close()
\tif resp.StatusCode >= 400 {
\t\tpe := &ProblemError{Status: resp.StatusCode, Code: "api_error"}
\t\t_ = json.NewDecoder(resp.Body).Decode(pe)
\t\treturn pe
\t}
\treturn json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) Suggest(ctx context.Context, query, sessionToken string) (map[string]any, error) {
\tq := url.Values{"q": {query}}
\tif sessionToken != "" {
\t\tq.Set("session_token", sessionToken)
\t}
\tvar out map[string]any
\terr := c.do(ctx, http.MethodGet, "/v1/suggest", q, nil, &out)
\treturn out, err
}

func (c *Client) Search(ctx context.Context, query string) (map[string]any, error) {
\tvar out map[string]any
\terr := c.do(ctx, http.MethodGet, "/v1/search", url.Values{"q": {query}}, nil, &out)
\treturn out, err
}

func (c *Client) Reverse(ctx context.Context, lat, lng float64) (map[string]any, error) {
\tq := url.Values{"lat": {fmt.Sprintf("%f", lat)}, "lng": {fmt.Sprintf("%f", lng)}}
\tvar out map[string]any
\terr := c.do(ctx, http.MethodGet, "/v1/reverse", q, nil, &out)
\treturn out, err
}

func (c *Client) Directions(ctx context.Context, payload map[string]any) (map[string]any, error) {
\tvar out map[string]any
\terr := c.do(ctx, http.MethodPost, "/v1/directions", nil, payload, &out)
\treturn out, err
}

func (c *Client) Elevation(ctx context.Context, payload map[string]any) (map[string]any, error) {
\tvar out map[string]any
\terr := c.do(ctx, http.MethodPost, "/v1/elevation", nil, payload, &out)
\treturn out, err
}

func (c *Client) ListDatasets(ctx context.Context) (map[string]any, error) {
\tvar out map[string]any
\terr := c.do(ctx, http.MethodGet, "/v1/datasets", nil, nil, &out)
\treturn out, err
}

func (c *Client) EvaluateGeofences(ctx context.Context, subject string, lat, lng float64) (map[string]any, error) {
\tvar out map[string]any
\terr := c.do(ctx, http.MethodPost, "/v1/geofences/evaluate", nil, map[string]any{"subject": subject, "lat": lat, "lng": lng}, &out)
\treturn out, err
}
`,
  },
  {
    rel: 'clients/php/src/Client.php',
    content: `<?php
// Generated from docs/openapi/v1.skeleton.json (v${apiVersion}, sha:${specHash})
declare(strict_types=1);

namespace MapsHQ;

class ApiException extends \\RuntimeException {
    public function __construct(public readonly int $status, public readonly string $errorCode, string $detail) {
        parent::__construct($detail, $status);
    }
}

class Client {
    public function __construct(
        private readonly string $apiKey,
        private readonly string $baseUrl = 'https://api.mapshq.org',
    ) {}

    public function request(string $method, string $path, array $query = [], ?array $body = null): array {
        $url = rtrim($this->baseUrl, '/') . $path;
        if ($query !== []) {
            $url .= '?' . http_build_query(array_filter($query, static fn($v) => $v !== null));
        }
        $headers = ["X-MapsHQ-Key: {$this->apiKey}", 'Accept: application/json'];
        $opts = ['http' => ['method' => $method, 'ignore_errors' => true, 'header' => implode("\\r\\n", $headers)]];
        if ($body !== null) {
            $opts['http']['header'] .= "\\r\\nContent-Type: application/json";
            $opts['http']['content'] = json_encode($body, JSON_THROW_ON_ERROR);
        }
        $raw = file_get_contents($url, false, stream_context_create($opts));
        $status = 200;
        if (isset($http_response_header[0]) && preg_match('/\\s(\\d{3})\\s/', $http_response_header[0], $m)) {
            $status = (int) $m[1];
        }
        $data = $raw ? json_decode($raw, true, 512, JSON_THROW_ON_ERROR) : [];
        if ($status >= 400) {
            throw new ApiException($status, (string) ($data['code'] ?? 'api_error'), (string) ($data['detail'] ?? 'Request failed'));
        }
        return $data;
    }

    public function suggest(string $q, ?string $sessionToken = null): array {
        return $this->request('GET', '/v1/suggest', ['q' => $q, 'session_token' => $sessionToken]);
    }

    public function search(string $q, ?array $countries = null): array {
        return $this->request('GET', '/v1/search', ['q' => $q, 'countries' => $countries ? implode(',', $countries) : null]);
    }

    public function reverse(float $lat, float $lng): array {
        return $this->request('GET', '/v1/reverse', ['lat' => $lat, 'lng' => $lng]);
    }

    public function directions(array $payload): array {
        return $this->request('POST', '/v1/directions', [], $payload);
    }

    public function elevation(array $payload): array {
        return $this->request('POST', '/v1/elevation', [], $payload);
    }

    public function listDatasets(): array {
        return $this->request('GET', '/v1/datasets');
    }

    public function evaluateGeofences(string $subject, float $lat, float $lng): array {
        return $this->request('POST', '/v1/geofences/evaluate', [], ['subject' => $subject, 'lat' => $lat, 'lng' => $lng]);
    }
}
`,
  },
  {
    rel: 'clients/ruby/lib/mapshq/client.rb',
    content: `# Generated from docs/openapi/v1.skeleton.json (v${apiVersion}, sha:${specHash})
require "json"
require "net/http"
require "securerandom"
require "uri"

module MapsHQ
  class Error < StandardError
    attr_reader :status, :code, :detail
    def initialize(status, code, detail)
      super(detail || "MapsHQ API error (\#{status})")
      @status = status
      @code = code
      @detail = detail
    end
  end

  class Client
    def initialize(key:, base_url: "https://api.mapshq.org")
      @key = key
      @base_url = base_url.chomp("/")
    end

    def request(method, path, params: {}, body: nil)
      uri = URI("\#{@base_url}\#{path}")
      clean = params.reject { |_, v| v.nil? }
      uri.query = URI.encode_www_form(clean) unless clean.empty?
      req_class = { "GET" => Net::HTTP::Get, "POST" => Net::HTTP::Post, "DELETE" => Net::HTTP::Delete }.fetch(method)
      req = req_class.new(uri)
      req["X-MapsHQ-Key"] = @key
      req["Accept"] = "application/json"
      if body
        req["Content-Type"] = "application/json"
        req.body = JSON.generate(body)
      end
      res = Net::HTTP.start(uri.hostname, uri.port, use_ssl: uri.scheme == "https") { |http| http.request(req) }
      data = res.body && !res.body.empty? ? JSON.parse(res.body) : {}
      raise Error.new(res.code.to_i, data["code"] || "api_error", data["detail"] || res.message) if res.code.to_i >= 400
      data
    end

    def suggest(q:, session_token: nil)
      request("GET", "/v1/suggest", params: { q: q, session_token: session_token })
    end

    def search(q:, countries: nil)
      request("GET", "/v1/search", params: { q: q, countries: countries&.join(",") })
    end

    def reverse(lat:, lng:)
      request("GET", "/v1/reverse", params: { lat: lat, lng: lng })
    end

    def directions(payload)
      request("POST", "/v1/directions", body: payload)
    end

    def elevation(payload)
      request("POST", "/v1/elevation", body: payload)
    end

    def list_datasets
      request("GET", "/v1/datasets")
    end

    def evaluate_geofences(subject:, lat:, lng:)
      request("POST", "/v1/geofences/evaluate", body: { subject: subject, lat: lat, lng: lng })
    end
  end
end
`,
  },
]

// Generate OpenAPI-derived Postman v2.1 collection (#194)
const items = Object.entries(spec.paths ?? {}).flatMap(([path, methods]) =>
  Object.entries(methods)
    .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m.toLowerCase()))
    .map(([method, op]) => ({
      name: `${method.toUpperCase()} ${path}${op.summary ? ` — ${op.summary}` : ''}`,
      request: {
        method: method.toUpperCase(),
        header: [{ key: 'X-MapsHQ-Key', value: '{{MAPSHQ_KEY}}' }],
        url: {
          raw: `{{MAPSHQ_BASE_URL}}${path}`,
          host: ['{{MAPSHQ_BASE_URL}}'],
          path: path.replace(/^\//, '').split('/'),
        },
      },
    })),
)

const collection = {
  info: {
    name: `MapsHQ API v${apiVersion}`,
    description: `Generated from docs/openapi/v1.skeleton.json (sha:${specHash})`,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'MAPSHQ_BASE_URL', value: 'https://api.mapshq.org' },
    { key: 'MAPSHQ_KEY', value: 'mapshq_pk_replace_me' },
  ],
  item: items,
}

files.push({
  rel: 'examples/mapshq.postman_collection.json',
  content: `${JSON.stringify(collection, null, 2)}\n`,
})

const checkMode = process.argv.includes('--check')
let drifted = 0

for (const f of files) {
  const full = join(ROOT, f.rel)
  if (checkMode) {
    const existing = existsSync(full) ? readFileSync(full, 'utf8') : ''
    if (existing !== f.content) {
      console.error(`DRIFT: ${f.rel} is out of date. Run: bun run scripts/generate-clients.ts`)
      drifted++
    }
  }
  else {
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, f.content, 'utf8')
    console.log(`wrote ${f.rel}`)
  }
}

if (checkMode && drifted > 0) {
  process.exit(1)
}
