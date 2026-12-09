# Generated from docs/openapi/v1.skeleton.json (v1.0.0-skeleton, sha:dc3d1961248c)
from __future__ import annotations
import json, urllib.parse, urllib.request, uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional


class MapsHQError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        detail: str,
        param: Optional[str] = None,
        signup_url: Optional[str] = None,
        upgrade_url: Optional[str] = None,
    ):
        super().__init__(detail or f"MapsHQ API error ({status})")
        self.status = status
        self.code = code
        self.detail = detail
        self.param = param
        self.signup_url = signup_url
        self.upgrade_url = upgrade_url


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
    def __init__(self, key: Optional[str] = None, base_url: str = "https://api.mapshq.org", timeout: float = 10.0):
        self.key = (key or "").strip() or None
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def _request(
        self,
        method: str,
        path: str,
        params: Optional[Dict[str, Any]] = None,
        body: Any = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        query = ""
        if params:
            clean = {k: (",".join(v) if isinstance(v, list) else v) for k, v in params.items() if v is not None}
            if clean:
                query = "?" + urllib.parse.urlencode(clean)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Accept": "application/json"}
        if self.key:
            headers["X-MapsHQ-Key"] = self.key
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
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
            raise MapsHQError(
                e.code,
                payload.get("code", "api_error"),
                payload.get("detail", str(e)),
                payload.get("param"),
                payload.get("signup_url"),
                payload.get("upgrade_url"),
            ) from e

    def session(self, token: Optional[str] = None) -> MapsHQSession:
        return MapsHQSession(self, token)

    def suggest(
        self,
        q: str,
        countries: Optional[List[str]] = None,
        limit: Optional[int] = None,
        session_token: Optional[str] = None,
        format: Optional[str] = None,
        fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/v1/suggest",
            {"q": q, "countries": countries, "limit": limit, "session_token": session_token, "format": format, "fields": fields},
        )

    def retrieve(
        self,
        feature_id: str,
        session_token: Optional[str] = None,
        format: Optional[str] = None,
        fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/v1/retrieve/{urllib.parse.quote(feature_id, safe='')}",
            {"session_token": session_token, "format": format, "fields": fields},
        )

    def search(
        self,
        q: str,
        countries: Optional[List[str]] = None,
        limit: Optional[int] = None,
        format: Optional[str] = None,
        fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        return self._request("GET", "/v1/search", {"q": q, "countries": countries, "limit": limit, "format": format, "fields": fields})

    def reverse(
        self,
        lat: float,
        lng: float,
        radius: Optional[int] = None,
        format: Optional[str] = None,
        fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        return self._request("GET", "/v1/reverse", {"lat": lat, "lng": lng, "radius": radius, "format": format, "fields": fields})

    def verify(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/v1/verify", body=payload)

    def bulk_geocode(
        self,
        items: List[Any],
        countries: Optional[List[str]] = None,
        language: Optional[str] = None,
        limit: Optional[int] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"items": items}
        if countries is not None:
            body["countries"] = countries
        if language is not None:
            body["language"] = language
        if limit is not None:
            body["limit"] = limit
        return self._request("POST", "/v1/geocode/bulk", body=body, idempotency_key=idempotency_key)

    def bulk_verify(
        self,
        items: List[Dict[str, Any]],
        countries: Optional[List[str]] = None,
        language: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"items": items}
        if countries is not None:
            body["countries"] = countries
        if language is not None:
            body["language"] = language
        return self._request("POST", "/v1/verify/bulk", body=body, idempotency_key=idempotency_key)

    def create_token(
        self,
        scopes: Optional[List[str]] = None,
        ttl_seconds: Optional[int] = None,
        origins: Optional[List[str]] = None,
        subject: Optional[str] = None,
        rate_per_second: Optional[int] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {}
        if scopes is not None:
            body["scopes"] = scopes
        if ttl_seconds is not None:
            body["ttl_seconds"] = ttl_seconds
        if origins is not None:
            body["origins"] = origins
        if subject is not None:
            body["subject"] = subject
        if rate_per_second is not None:
            body["rate_per_second"] = rate_per_second
        return self._request("POST", "/v1/tokens", body=body, idempotency_key=idempotency_key)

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
