"""Keeps one visitor, or one bug, from spoiling the app for everyone.

* Limits per visitor. Counts live in memory for a few minutes and are never saved.
* Small request bodies only, and safe browser headers on every page.
* An unexpected error gives a short reference that can be found in the log. Set ALERT_URL to be told about it.
"""
import collections, hashlib, ipaddress, logging, os, re, secrets, threading, time
import httpx
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError, OperationalError

log = logging.getLogger("whifftrace")
BIGGEST = 20_000           # bytes. The largest honest request is under 1 kB
KEY = secrets.token_bytes(16)
C = r"/api/cases/[^/]+/"
# What, how many, in how many seconds. Generous on purpose: a whole school or office can share one address.
LIMITS = [("POST", re.compile(p + "$"), n, s) for p, n, s in (
    (r"/api/cases", 20, 3600), (C + "reports", 60, 600), (C + "volunteers", 60, 600), (C + "ask", 60, 600), (C + "predict", 30, 600),
    (C + "street", 120, 600), (C + "(withdraw|delete|outcome)", 30, 600), (C + "inspector", 60, 600), (r"/api/inspect/[^/]+", 60, 600), (r"/api/near", 60, 600), (r"/api/(preview|wind)", 120, 600), (r"/api/me/.+", 200, 600),
    (r"/api/demo(/hide)?", 60, 600), (r"/api/demo/[^/]+/ask", 200, 600), (r"/api/(challenge|one-more)", 400, 600))]
LIMITS += [("GET", re.compile(p + "$"), n, s) for p, n, s in ((C + "(futures|why)", 600, 600), (C + "windtry", 600, 600), (C + "replay", 200, 600), (r"/case/[^/]+/.+", 120, 600), (r"/api/inspect/[^/]+", 400, 600))]
_seen, _lock = collections.OrderedDict(), threading.Lock()

HEADERS = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "SAMEORIGIN",
           "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=()",
           "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
           "img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"}


def visitor(request):
    """An address that belongs to one visitor, or None when only the hosting proxy can be seen (then nobody is limited)."""
    h = request.headers
    raw = h.get("cf-connecting-ip") or h.get("x-real-ip") or h.get("x-forwarded-for", "").split(",")[0] or (request.client.host if request.client else "")
    try:
        ip = ipaddress.ip_address(raw.strip())
    except ValueError:
        return None
    if not ip.is_global:
        return None
    # One home gets a whole /64 block of IPv6 addresses.
    text = str(ipaddress.ip_network((ip, 64), strict=False)) if ip.version == 6 else str(ip)
    return hashlib.blake2b(text.encode(), key=KEY, digest_size=12).hexdigest()


def too_many(who, method, path, now=None):
    """Seconds to wait, or 0 if this request is fine."""
    now = time.monotonic() if now is None else now
    for i, (m, pattern, most, span) in enumerate(LIMITS):
        if m == method and pattern.match(path):
            with _lock:
                times = _seen.setdefault((who, i), collections.deque()); _seen.move_to_end((who, i))
                while times and now - times[0] >= span: times.popleft()
                while len(_seen) > 20_000: _seen.popitem(last=False)
                if len(times) >= most:
                    return int(span - (now - times[0])) + 1
                times.append(now)
            return 0
    return 0


_told = [0.0]


def tell(text):
    """Optional alert, at most one every five minutes. Holds the error type and the route, never anyone's data."""
    url = os.getenv("ALERT_URL")
    if not url or time.time() - _told[0] < 300:
        return
    _told[0] = time.time()

    def go():
        try:
            httpx.post(url, json={"text": text, "content": text}, timeout=10)
        except httpx.HTTPError:
            log.warning("The alert could not be sent")
    threading.Thread(target=go, daemon=True).start()


def plain(v):
    """Text without control characters and broken half characters, which a database refuses."""
    return "".join(ch for ch in v if ch in "\n\t" or ch >= " " and not "\ud800" <= ch <= "\udfff") if isinstance(v, str) else v


class TooLarge(Exception):
    pass


class SmallBodies:
    """Counts what really arrives, for a request that does not say how large it is."""
    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        got, started = 0, False

        async def counted():
            nonlocal got
            m = await receive(); got += len(m.get("body", b""))
            if got > BIGGEST:
                raise TooLarge
            return m

        async def noted(m):
            nonlocal started
            started = True; await send(m)
        try:
            await self.app(scope, counted, noted)
        except TooLarge:
            if not started:
                await JSONResponse({"detail": "That request is too large."}, 413, {**HEADERS, "Connection": "close"})(scope, receive, send)


def install(app):
    @app.middleware("http")
    async def protect(request: Request, call_next):
        size = request.headers.get("content-length", "0")
        wait = 0
        if "\0" in request.url.path or "%00" in request.url.path:
            r = JSONResponse({"detail": "Not found"}, 404)
        elif not size.isdigit() or int(size) > BIGGEST:
            r = JSONResponse({"detail": "That request is too large."}, 413)
        elif (who := visitor(request)) and (wait := too_many(who, request.method, request.url.path)):
            r = JSONResponse({"detail": {"code": "too_many", "text": "Too many requests from your connection. Please wait a few minutes."}}, 429, {"Retry-After": str(wait)})
        else:
            r = await call_next(request)
        for k, v in HEADERS.items():
            r.headers.setdefault(k, v)
        return r

    app.add_middleware(SmallBodies)

    @app.exception_handler(RequestValidationError)
    async def not_valid(request, e):
        # Says what is wrong without repeating what was sent, which may not even be valid JSON (NaN, for example).
        return JSONResponse({"detail": [{"type": x["type"], "loc": list(x["loc"]), "msg": x["msg"]} for x in e.errors()]}, 422)

    async def unreadable(request, e):
        return JSONResponse({"detail": "That request could not be read."}, 422)
    for kind in (DataError, UnicodeError, RecursionError):
        app.add_exception_handler(kind, unreadable)

    @app.exception_handler(OperationalError)
    async def no_database(request, e):
        log.error("Database problem on %s: %s", request.url.path.split("/")[1:3], type(e).__name__)
        tell("WhiffTrace: the database is not answering")
        return JSONResponse({"detail": {"code": "busy", "text": "The server is busy. Please try again in a moment."}}, 503, {"Retry-After": "5"})

    @app.exception_handler(Exception)
    async def broken(request, e):
        ref = secrets.token_hex(4); route = getattr(request.scope.get("route"), "path", "unknown route")
        log.error("Error %s on %s", ref, route, exc_info=e)
        tell(f"WhiffTrace error {ref}: {type(e).__name__} on {route}")
        return JSONResponse({"detail": {"code": "broken", "text": f"Something went wrong on our side. Reference: {ref}", "ref": ref}}, 500, dict(HEADERS))
