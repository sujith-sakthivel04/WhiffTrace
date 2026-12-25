"""Outside data: wind (Open-Meteo) and possible sources (OpenStreetMap). No API keys."""
import logging, math, time
import httpx
from .engine import Wind

log = logging.getLogger("whifftrace")
_cache, _down = {}, {}
STALE = 6 * 3600           # an older wind forecast is still far better than none


class Upstream(Exception):
    pass


def _cached(key, ttl, fn):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    if len(_cache) > 500:
        _cache.clear(); _down.clear()
    val = fn(); _cache[key] = (time.time(), val)
    return val


def _sturdy(key, ttl, fn):
    """Like _cached, but if the service fails, the last good answer is used for a few hours, and the service gets a minute's rest."""
    hit = _cache.get(key); err = _down.get(key)
    if err is None or time.time() - err[0] > 60:
        try:
            val = _cached(key, ttl, fn); _down.pop(key, None)
            return val
        except Upstream as e:
            err = _down[key] = (time.time(), str(e)); log.warning("Wind service failed")
    if hit and time.time() - hit[0] < STALE:
        return hit[1]
    raise Upstream(err[1])


def wind(lat, lon, since):
    """Hourly wind from before `since` up to two days ahead."""
    lat, lon = round(lat, 2), round(lon, 2)
    days = min(92, int((time.time() - since) // 86400) + 2)

    def get():
        try:
            r = httpx.get("https://api.open-meteo.com/v1/forecast", timeout=10, params={
                "latitude": lat, "longitude": lon, "hourly": "wind_speed_10m,wind_direction_10m",
                "wind_speed_unit": "ms", "timeformat": "unixtime", "past_days": days, "forecast_days": 2})
            r.raise_for_status(); h = r.json()["hourly"]
            rows = [(t, s, math.radians(d)) for t, s, d in zip(h["time"], h["wind_speed_10m"], h["wind_direction_10m"])
                    if s is not None and d is not None]
            # Weather says where wind comes FROM; the engine wants where it blows TO.
            return Wind([t for t, *_ in rows], [-s * math.sin(d) for _, s, d in rows], [-s * math.cos(d) for _, s, d in rows])
        except (httpx.HTTPError, KeyError, ValueError) as e:
            raise Upstream("Wind data is unavailable right now. Reports are saved; try again shortly.") from e
    return _sturdy(("wind", lat, lon, days), 900, get)


def places(lat, lon, radius_km=12):
    """Industrial sites, landfills, sewage plants and similar. Returns [] if OpenStreetMap is down."""
    a = f"(around:{int(radius_km * 1000)},{round(lat, 2)},{round(lon, 2)})"
    q = (f'[out:json][timeout:20];(nwr["man_made"="wastewater_plant"]{a};nwr["landuse"="landfill"]{a};'
         f'nwr["man_made"="works"]{a};nwr["landuse"="industrial"]["name"]{a};nwr["power"="plant"]{a};'
         f'nwr["amenity"="waste_transfer_station"]{a};);out center tags 300;')

    def get():
        r = httpx.post("https://overpass-api.de/api/interpreter", data={"data": q}, timeout=25,
                       headers={"User-Agent": "WhiffTrace/1.0 (student hackathon project)"})
        r.raise_for_status(); out = []
        for e in r.json()["elements"]:
            c, g = e.get("center", e), e.get("tags", {})
            kind = g.get("man_made") or g.get("landuse") or g.get("power") or g.get("amenity")
            if "lat" in c:
                out.append({"name": g.get("name", "Unnamed " + kind.replace("_", " ")), "kind": kind, "lat": c["lat"], "lon": c["lon"]})
        return out
    key = ("places", round(lat, 2), round(lon, 2))
    if time.time() - _down.get(key, (0,))[0] < 600:    # it failed a moment ago: do not make everyone wait again
        return []
    try:
        return _cached(key, 86400, get)
    except (httpx.HTTPError, KeyError, ValueError) as e:
        _down[key] = (time.time(), ""); log.warning("OpenStreetMap lookup failed: %s", type(e).__name__)
        return []
