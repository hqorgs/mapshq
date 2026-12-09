# Generated from docs/openapi/v1.skeleton.json (v1.0.0-skeleton, sha:dc3d1961248c)
require "json"
require "net/http"
require "securerandom"
require "uri"

module MapsHQ
  class Error < StandardError
    attr_reader :status, :code, :detail, :signup_url, :upgrade_url
    def initialize(status, code, detail, signup_url: nil, upgrade_url: nil)
      super(detail || "MapsHQ API error (#{status})")
      @status = status
      @code = code
      @detail = detail
      @signup_url = signup_url
      @upgrade_url = upgrade_url
    end
  end

  class Client
    def initialize(key: nil, base_url: "https://api.mapshq.org")
      @key = key && !key.strip.empty? ? key.strip : nil
      @base_url = base_url.chomp("/")
    end

    def request(method, path, params: {}, body: nil, idempotency_key: nil)
      uri = URI("#{@base_url}#{path}")
      clean = params.reject { |_, v| v.nil? }
      uri.query = URI.encode_www_form(clean) unless clean.empty?
      req_class = { "GET" => Net::HTTP::Get, "POST" => Net::HTTP::Post, "DELETE" => Net::HTTP::Delete }.fetch(method)
      req = req_class.new(uri)
      req["X-MapsHQ-Key"] = @key if @key
      req["Idempotency-Key"] = idempotency_key if idempotency_key && !idempotency_key.empty?
      req["Accept"] = "application/json"
      if body
        req["Content-Type"] = "application/json"
        req.body = JSON.generate(body)
      end
      res = Net::HTTP.start(uri.hostname, uri.port, use_ssl: uri.scheme == "https") { |http| http.request(req) }
      data = res.body && !res.body.empty? ? JSON.parse(res.body) : {}
      if res.code.to_i >= 400
        raise Error.new(
          res.code.to_i,
          data["code"] || "api_error",
          data["detail"] || res.message,
          signup_url: data["signup_url"],
          upgrade_url: data["upgrade_url"],
        )
      end
      data
    end

    def suggest(q:, session_token: nil, format: nil, fields: nil)
      request("GET", "/v1/suggest", params: { q: q, session_token: session_token, format: format, fields: fields&.join(",") })
    end

    def retrieve(id:, session_token: nil, format: nil, fields: nil)
      request("GET", "/v1/retrieve/#{URI.encode_www_form_component(id)}", params: { session_token: session_token, format: format, fields: fields&.join(",") })
    end

    def search(q:, countries: nil, format: nil, fields: nil)
      request("GET", "/v1/search", params: { q: q, countries: countries&.join(","), format: format, fields: fields&.join(",") })
    end

    def reverse(lat:, lng:, format: nil, fields: nil)
      request("GET", "/v1/reverse", params: { lat: lat, lng: lng, format: format, fields: fields&.join(",") })
    end

    def verify(payload)
      request("POST", "/v1/verify", body: payload)
    end

    def bulk_geocode(items:, countries: nil, language: nil, limit: nil, idempotency_key: nil)
      payload = { items: items }
      payload[:countries] = countries unless countries.nil?
      payload[:language] = language unless language.nil?
      payload[:limit] = limit unless limit.nil?
      request("POST", "/v1/geocode/bulk", body: payload, idempotency_key: idempotency_key)
    end

    def bulk_verify(items:, countries: nil, language: nil, idempotency_key: nil)
      payload = { items: items }
      payload[:countries] = countries unless countries.nil?
      payload[:language] = language unless language.nil?
      request("POST", "/v1/verify/bulk", body: payload, idempotency_key: idempotency_key)
    end

    def create_token(scopes: nil, ttl_seconds: nil, origins: nil, subject: nil, rate_per_second: nil, idempotency_key: nil)
      payload = {}
      payload[:scopes] = scopes unless scopes.nil?
      payload[:ttl_seconds] = ttl_seconds unless ttl_seconds.nil?
      payload[:origins] = origins unless origins.nil?
      payload[:subject] = subject unless subject.nil?
      payload[:rate_per_second] = rate_per_second unless rate_per_second.nil?
      request("POST", "/v1/tokens", body: payload, idempotency_key: idempotency_key)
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
