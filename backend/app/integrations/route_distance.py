"""Road distance between two places.

Default provider: OpenStreetMap (Nominatim for place names, OSRM for the route). Free, no key, driving only,
meant for light use. If GOOGLE_MAPS_API_KEY is set, Google's Routes API is used instead (key stays server-side).
Both return a DRIVING road distance; the travel mode the user picks is self-reported and not checked.
"""
import asyncio
import os
import time

import httpx

NOMINATIM = "https://nominatim.openstreetmap.org/search"
OSRM = "https://router.project-osrm.org/route/v1/driving/{lon1},{lat1};{lon2},{lat2}"
GOOGLE = "https://routes.googleapis.com/directions/v2:computeRoutes"
# Nominatim's usage policy asks for an identifying User-Agent (add a contact email via ROUTE_USER_AGENT).
UA = os.environ.get("ROUTE_USER_AGENT", "carbon-aura/1.0")
MIN_INTERVAL = 1.1      # Nominatim allows at most 1 request per second
TIMEOUT = 8.0
CACHE_MAX = 500

_cache = {}
_throttle = asyncio.Lock()
_last_call = 0.0


class RouteError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def get_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT, headers={"User-Agent": UA})


def provider() -> str:
    return "google" if os.environ.get("GOOGLE_MAPS_API_KEY", "").strip() else "osrm"


async def _geocode(client, query):
    global _last_call
    async with _throttle:
        wait = MIN_INTERVAL - (time.monotonic() - _last_call)
        if wait > 0:
            await asyncio.sleep(wait)
        r = await client.get(NOMINATIM, params={"q": query, "format": "jsonv2", "limit": 1, "countrycodes": "in"})
        _last_call = time.monotonic()
    r.raise_for_status()
    data = r.json()
    if not data:
        raise RouteError(404, f"Couldn't find a place called '{query}'. Try adding the area or city.")
    return float(data[0]["lat"]), float(data[0]["lon"]), str(data[0].get("display_name", query))[:160]


async def _osrm(client, a, b):
    r = await client.get(OSRM.format(lon1=a[1], lat1=a[0], lon2=b[1], lat2=b[0]), params={"overview": "false"})
    r.raise_for_status()
    data = r.json()
    if data.get("code") != "Ok" or not data.get("routes"):
        raise RouteError(404, "No driving route found between those places.")
    return float(data["routes"][0]["distance"])


async def _google(client, key, origin, destination):
    r = await client.post(
        GOOGLE,
        headers={"X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters", "Content-Type": "application/json"},
        json={"origin": {"address": origin}, "destination": {"address": destination}, "travelMode": "DRIVE", "regionCode": "IN"})
    if r.status_code != 200:
        raise RouteError(502, f"Google Routes API returned an error (HTTP {r.status_code}). Check the key and that Routes API is enabled.")
    routes = r.json().get("routes") or []
    if not routes or "distanceMeters" not in routes[0]:
        raise RouteError(404, "No driving route found between those places.")
    return float(routes[0]["distanceMeters"])


async def search(query: str, limit: int = 5) -> list[dict]:
    """Address suggestions for saved places (OpenStreetMap Nominatim, India only, throttled and cached)."""
    global _last_call
    ck = ("search", query.lower())
    if ck in _cache:
        return _cache[ck]
    try:
        async with get_client() as client:
            async with _throttle:
                wait = MIN_INTERVAL - (time.monotonic() - _last_call)
                if wait > 0:
                    await asyncio.sleep(wait)
                r = await client.get(NOMINATIM, params={"q": query, "format": "jsonv2", "limit": limit, "countrycodes": "in"})
                _last_call = time.monotonic()
            r.raise_for_status()
            data = r.json()
    except httpx.HTTPError:
        raise RouteError(502, "Address search is unavailable right now. Try again, or type the address yourself.")
    out = [{"address": str(d.get("display_name", ""))[:300], "lat": float(d["lat"]), "lon": float(d["lon"])} for d in data]
    if len(_cache) >= CACHE_MAX:
        _cache.pop(next(iter(_cache)))
    _cache[ck] = out
    return out


async def compute(origin: str, destination: str, a_coords: tuple[float, float] | None = None,
                  b_coords: tuple[float, float] | None = None) -> dict:
    """Driving distance. With coordinates from a saved place, that end is not geocoded again."""
    prov = provider()
    ck = (prov, origin.lower(), destination.lower(), a_coords, b_coords)
    if ck in _cache:
        return {**_cache[ck], "cached": True}
    try:
        async with get_client() as client:
            if prov == "google":
                o = f"{a_coords[0]},{a_coords[1]}" if a_coords else origin
                d = f"{b_coords[0]},{b_coords[1]}" if b_coords else destination
                meters = await _google(client, os.environ["GOOGLE_MAPS_API_KEY"].strip(), o, d)
                found = {"origin": None, "destination": None}
            else:
                a = (*a_coords, origin) if a_coords else await _geocode(client, origin)
                b = (*b_coords, destination) if b_coords else await _geocode(client, destination)
                meters = await _osrm(client, a, b)
                found = {"origin": a[2], "destination": b[2]}
    except RouteError:
        raise
    except httpx.HTTPError:
        raise RouteError(502, "Route lookup is unavailable right now. Try again, or type the distance yourself.")
    out = {"provider": prov, "distance_km": round(meters / 1000, 1), "basis": "driving road distance",
           "matched_origin": found["origin"], "matched_destination": found["destination"], "cached": False}
    if len(_cache) >= CACHE_MAX:
        _cache.pop(next(iter(_cache)))
    _cache[ck] = out
    return out
