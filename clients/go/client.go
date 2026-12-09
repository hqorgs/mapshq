// Generated from docs/openapi/v1.skeleton.json (v1.0.0-skeleton, sha:dc3d1961248c)
package mapshq

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

type ProblemError struct {
	Status     int    `json:"status"`
	Code       string `json:"code"`
	Detail     string `json:"detail"`
	Param      string `json:"param,omitempty"`
	SignupURL  string `json:"signup_url,omitempty"`
	UpgradeURL string `json:"upgrade_url,omitempty"`
}

func (e *ProblemError) Error() string {
	return fmt.Sprintf("mapshq %d (%s): %s", e.Status, e.Code, e.Detail)
}

type Client struct {
	Key        string
	BaseURL    string
	HTTPClient *http.Client
}

func NewClient(key string) *Client {
	return &Client{Key: strings.TrimSpace(key), BaseURL: "https://api.mapshq.org", HTTPClient: http.DefaultClient}
}

func NewPublicClient() *Client {
	return NewClient("")
}

func (c *Client) do(ctx context.Context, method, path string, q url.Values, body any, idempotencyKey string, out any) error {
	u := strings.TrimRight(c.BaseURL, "/") + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	var buf *bytes.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		buf = bytes.NewReader(b)
	} else {
		buf = bytes.NewReader(nil)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, buf)
	if err != nil {
		return err
	}
	if c.Key != "" {
		req.Header.Set("X-MapsHQ-Key", c.Key)
	}
	if idempotencyKey != "" {
		req.Header.Set("Idempotency-Key", idempotencyKey)
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		pe := &ProblemError{Status: resp.StatusCode, Code: "api_error"}
		_ = json.NewDecoder(resp.Body).Decode(pe)
		return pe
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) Suggest(ctx context.Context, query, sessionToken string) (map[string]any, error) {
	q := url.Values{"q": {query}}
	if sessionToken != "" {
		q.Set("session_token", sessionToken)
	}
	var out map[string]any
	err := c.do(ctx, http.MethodGet, "/v1/suggest", q, nil, "", &out)
	return out, err
}

func (c *Client) Retrieve(ctx context.Context, featureID, sessionToken string) (map[string]any, error) {
	q := url.Values{}
	if sessionToken != "" {
		q.Set("session_token", sessionToken)
	}
	var out map[string]any
	err := c.do(ctx, http.MethodGet, "/v1/retrieve/"+url.PathEscape(featureID), q, nil, "", &out)
	return out, err
}

func (c *Client) Search(ctx context.Context, query string) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodGet, "/v1/search", url.Values{"q": {query}}, nil, "", &out)
	return out, err
}

func (c *Client) Reverse(ctx context.Context, lat, lng float64) (map[string]any, error) {
	q := url.Values{"lat": {fmt.Sprintf("%f", lat)}, "lng": {fmt.Sprintf("%f", lng)}}
	var out map[string]any
	err := c.do(ctx, http.MethodGet, "/v1/reverse", q, nil, "", &out)
	return out, err
}

func (c *Client) Verify(ctx context.Context, payload map[string]any) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/verify", nil, payload, "", &out)
	return out, err
}

func (c *Client) BulkGeocode(ctx context.Context, payload map[string]any, idempotencyKey string) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/geocode/bulk", nil, payload, idempotencyKey, &out)
	return out, err
}

func (c *Client) BulkVerify(ctx context.Context, payload map[string]any, idempotencyKey string) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/verify/bulk", nil, payload, idempotencyKey, &out)
	return out, err
}

func (c *Client) CreateToken(ctx context.Context, payload map[string]any, idempotencyKey string) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/tokens", nil, payload, idempotencyKey, &out)
	return out, err
}

func (c *Client) Directions(ctx context.Context, payload map[string]any) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/directions", nil, payload, "", &out)
	return out, err
}

func (c *Client) Elevation(ctx context.Context, payload map[string]any) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/elevation", nil, payload, "", &out)
	return out, err
}

func (c *Client) ListDatasets(ctx context.Context) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodGet, "/v1/datasets", nil, nil, "", &out)
	return out, err
}

func (c *Client) EvaluateGeofences(ctx context.Context, subject string, lat, lng float64) (map[string]any, error) {
	var out map[string]any
	err := c.do(ctx, http.MethodPost, "/v1/geofences/evaluate", nil, map[string]any{"subject": subject, "lat": lat, "lng": lng}, "", &out)
	return out, err
}
