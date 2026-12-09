<?php
// Generated from docs/openapi/v1.skeleton.json (v1.0.0-skeleton, sha:397325bd9ae3)
declare(strict_types=1);

namespace MapsHQ;

class ApiException extends \RuntimeException {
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
        $opts = ['http' => ['method' => $method, 'ignore_errors' => true, 'header' => implode("\r\n", $headers)]];
        if ($body !== null) {
            $opts['http']['header'] .= "\r\nContent-Type: application/json";
            $opts['http']['content'] = json_encode($body, JSON_THROW_ON_ERROR);
        }
        $raw = file_get_contents($url, false, stream_context_create($opts));
        $status = 200;
        if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) {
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
