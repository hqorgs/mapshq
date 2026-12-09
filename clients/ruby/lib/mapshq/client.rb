# Generated from docs/openapi/v1.skeleton.json (v1.0.0-skeleton, sha:397325bd9ae3)
require "json"
require "net/http"
require "securerandom"
require "uri"

module MapsHQ
  class Error < StandardError
    attr_reader :status, :code, :detail
    def initialize(status, code, detail)
      super(detail || "MapsHQ API error (#{status})")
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
      uri = URI("#{@base_url}#{path}")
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
