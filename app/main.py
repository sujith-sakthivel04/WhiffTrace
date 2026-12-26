import collections, csv, mimetypes, functools, hashlib, hmac, html, io, json, math, os, pathlib, secrets, threading, time
from datetime import datetime, timezone
from typing import Annotated
import numpy as np
from contextlib import asynccontextmanager
from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import HTMLResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, BeforeValidator, Field
import sqlalchemy as sa
from . import guard, mail, services, store, witness, why
from .engine import Case, Report, Wind, make_grid
from .questions import challenge as test_lead, futures
from .simulate import World


def tidy():
    """Once an hour, forget where volunteers were once their time is long over."""
    try:
        one_more_case(36)      # the example on the home page is slow the first time, so nobody has to wait for it
    except Exception as e:
        guard.log.warning("Home example not ready early: %s", type(e).__name__)
    while True:
        try:
            witness.forget_old()
        except Exception as e:
            guard.log.warning("Clean-up will retry: %s", type(e).__name__)
        time.sleep(3600)


@asynccontextmanager
async def lifespan(_):
    mail.start(lambda cid: Geo(need(cid)), target_of)
    threading.Thread(target=tidy, daemon=True, name="tidy").start()
    yield


app = FastAPI(title="WhiffTrace", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
guard.install(app)
STATIC = pathlib.Path(__file__).parent / "dist"   # built from web/ with `npm run build`
# Changes whenever any static file changes. It is part of every file address, so a new deploy is never
# mixed with cached old files, and relative links inside CSS and scripts get the new address too.
VERSION = hashlib.sha256(b"".join(p.read_bytes() for p in sorted(STATIC.rglob("*")) if p.is_file())).hexdigest()[:10]
ASSETS = f"/static/{VERSION}"
WINDOW = 6 * 3600          # a live case uses the last six hours of reports
SALT = os.getenv("DEVICE_SALT") or store.keep("device_salt", lambda: secrets.token_hex(16))
KINDS = {"rotten egg", "burning", "chemical", "sewage", "garbage", "other", "none"}
# People describe one smell in different words, so only clearly different families are kept apart.
FAMILY = {"rotten egg": "rotten", "sewage": "rotten", "garbage": "rotten", "burning": "burning", "chemical": "chemical"}
OUTCOMES = {"sent": "The report was sent to an authority.", "found": "Someone inspected and found a source.",
            "nothing": "Someone inspected and found nothing.", "stopped": "The smell stopped."}
VISITS = {"received": "The report was received.", "inspected": "The area was inspected. No result has been given yet.", "found": "The area was inspected and a source was found.", "nothing": "The area was inspected and nothing was found."}
MESSAGES = {"not_enough_evidence": "There is nothing solid to point at yet.",
            "narrowing": "The source is probably inside the shaded area.",
            "located": "This lead survived the latest answers. Treat it as a place to start looking: the true source can be a few km outside it."}


# Typed text without the invisible characters that a database cannot store.
Typed = Annotated[str, BeforeValidator(guard.plain)]


class NewCase(BaseModel):
    title: Typed = Field("Unknown smell", min_length=1, max_length=80)
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    kind: str = "other"


class NewReport(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    smell: bool
    kind: str = "other"
    note: Typed = Field("", max_length=600)
    device: Typed = Field(min_length=8, max_length=80)


class Geo:
    """Flat km coordinates around the case."""
    def __init__(self, c):
        self.lat, self.lon = c["lat"], c["lon"]
        self.kx, self.ky = 111.32 * math.cos(math.radians(self.lat)), 110.57
    def xy(self, lat, lon): return (lon - self.lon) * self.kx, (lat - self.lat) * self.ky
    def ll(self, p): return round(self.lat + float(p[1]) / self.ky, 5), round(self.lon + float(p[0]) / self.kx, 5)


def need(cid):
    c = store.get_case(cid)
    if not c:
        raise HTTPException(404, "Case not found")
    return c


@functools.lru_cache(64)
def world(seed, t0, place=None):
    """place is where a player hid the smell and which way they made the wind blow: (x, y, degrees or None)."""
    w = World(np.random.default_rng(seed), hours=14, t0=t0)
    if place:
        w.source = np.array(place[:2])
        if place[2] is not None:       # the same wind, wobble and wrong readings, turned as a whole
            i = np.searchsorted(w.t, t0 + 4 * 3600); a = math.atan2(w.v[i], w.u[i]) - math.radians(90 - place[2]); c, s = math.cos(a), math.sin(a)
            for o in (w, w.measured):
                o.u, o.v = o.u * c + o.v * s, o.v * c - o.u * s
    return w, np.random.default_rng(seed + 1).uniform(-9, 9, (150, 2))


def world_of(c):
    h = witness.one(sa.select(store.hidden).where(store.hidden.c.case_id == c["id"]))
    return world(c["demo_seed"], c["created"], (h["x"], h["y"], h["towards"]) if h else None)


def now_of(c): return c["clock"] if c["demo_seed"] is not None else time.time()


def context(c):
    if c["demo_seed"] is not None:
        w, people = world_of(c)
        return w.measured, people
    a = np.arange(-6, 6.1, 0.75); x, y = np.meshgrid(a, a)
    pts = np.c_[x.ravel(), y.ravel()]
    return services.wind(c["lat"], c["lon"], c["created"]), pts[np.hypot(*pts.T) <= 6]


def target_of(cid):
    m = witness.one(sa.select(store.case_meta).where(store.case_meta.c.case_id == cid))
    if m:
        return m["target"]
    return next((r["kind"] for r in store.answers(cid) if r["smell"]), "other")


def matches(kind, target):
    """A "yes" to a clearly different smell belongs to another case. It is saved, not used."""
    a, b = FAMILY.get(kind), FAMILY.get(target)
    return a is None or b is None or a == b


def split(c, rs):
    """Reports the engine uses, the moment it looks from, and why the others are left out."""
    now, last = now_of(c), max((r["t"] for r in rs), default=now_of(c))
    old = c["demo_seed"] is None and now - last > WINDOW
    # A finished case keeps its last result, clearly marked, so the report can still be printed tomorrow.
    end = last if old or c["demo_seed"] is not None else now
    target = target_of(c["id"]); recent = [r for r in rs if end - WINDOW <= r["t"] <= max(end, last)]
    used = [r for r in recent if not r["smell"] or matches(r["kind"], target)]
    return used, end if old else now, {"historical": old, "used": len(used), "older": len(rs) - len(recent), "other_smell": len(recent) - len(used)}


_solved = collections.OrderedDict()


def solve(c, rs=None):
    geo = Geo(c); rs = store.answers(c["id"]) if rs is None else rs
    used, now, _ = split(c, rs); wind, cand = context(c)
    key = (c["id"], tuple(r["id"] for r in used), id(wind))
    case = _solved.get(key)
    if case is None:
        # The newest solved state of this case whose answers all come first here: only the new ones are then worked out.
        before = next((v for k, v in reversed(list(_solved.items())) if k[0] == key[0] and k[2] == key[2] and 0 < len(k[1]) < len(key[1]) and key[1][:len(k[1])] == k[1]), None)
        case = Case([Report(*geo.xy(r["lat"], r["lon"]), r["t"], r["smell"]) for r in used], wind, make_grid(0, 0), before)
        _solved[key] = case
        while len(_solved) > 40: _solved.popitem(last=False)
    return case, geo, wind, cand, now, rs


def paths(wind, times):
    """The air's way back from each reporting time: [east km, north km, puff width km] every 10 minutes."""
    out = {}
    for t in sorted(set(times)):
        dx, dy, d = wind.back_path(t)
        out[str(t)] = [[round(float(x), 2), round(float(y), 2), round(float(.3 + .25 * q), 2)] for x, y, q in zip(dx, dy, d)][:19]
    return out


def score_predictions(c, rs, geo):
    """Compare each sealed prediction with reports that arrived afterwards."""
    out = []
    for p in store.rows(store.predictions, c["id"]):
        pts = json.loads(p["points"]); P = np.array([[*geo.xy(a, b), q] for a, b, q in pts])
        later = [r for r in rs if r["id"] > p["after_report"] and abs(r["t"] - p["target"]) <= 1800]
        hits, brier = 0, []
        for r in later:
            x, y = geo.xy(r["lat"], r["lon"]); q = P[np.hypot(P[:, 0] - x, P[:, 1] - y).argmin(), 2]
            hits += (q >= .4) == r["smell"]; brier.append((q - r["smell"]) ** 2)
        out.append({"made": p["made"], "target": p["target"], "seal": p["hash"][:12], "checked": len(later), "matched": int(hits),
                    "brier": round(float(np.mean(brier)), 3) if brier else None, "points": [z for z in pts if z[2] >= .25]})
    return out


def witnesses(c):
    demo = c["demo_seed"] is not None
    return {**witness.scorecard(c["id"]), "available": len(witness.available(c["id"], demo=demo)), "recent": witness.recently_answered(c["id"], demo), "here": len(witness.reachable(c["id"]))}


def outcome(cid):
    return witness.one(sa.select(store.outcomes.c.what, store.outcomes.c.t).where(store.outcomes.c.case_id == cid))


def visit(cid):
    """The newest thing reported back through the inspector link."""
    V = store.visits
    return witness.one(sa.select(V.c.what, V.c.t).where(V.c.case_id == cid).order_by(V.c.id.desc()).limit(1))


def seals(c, rs):
    """The marks printed beside each answer. They are keyed with a secret of this case: a bare hash of a short record
    could be reversed by trying every place, and would give away more than the blurred location."""
    m = witness.one(sa.select(store.case_meta.c.owner).where(store.case_meta.c.case_id == c["id"])); key = (m["owner"] if m else SALT).encode()
    return [hmac.new(key, r["hash"].encode(), "sha256").hexdigest()[:12] for r in rs]


def wind_at(wind, t):
    u, v = float(np.interp(t, wind.t, wind.u)), float(np.interp(t, wind.t, wind.v))
    return {"speed": round(math.hypot(u, v), 1), "towards": round(math.degrees(math.atan2(u, v)) % 360)}


def analyse(c):
    rs = store.answers(c["id"])
    out = store.gone(c["id"]); used, at, why = split(c, rs); keep = {r["id"] for r in used}
    # Public points on real cases are blurred to about 500 m.
    blur = (lambda v: round(v, 3)) if c["demo_seed"] is not None else store.rough
    pub = [{"t": r["t"], "used": r["id"] in keep, "lat": blur(r["lat"]), "lon": blur(r["lon"]), "smell": r["smell"], "kind": r["kind"]} for r in rs]
    base = {"id": c["id"], "title": c["title"], "lat": c["lat"], "lon": c["lon"], "demo": c["demo_seed"] is not None, "now": now_of(c), "target": target_of(c["id"]), **why, "as_of": at,
            "witnesses": witnesses(c), "reports": pub, "paths": {}, "chain_ok": store.chain_ok(store.rows(store.reports, c["id"]), out), "rev": len(rs) + 2 * len(out), "withdrawn": len(out), "outcome": outcome(c["id"]), "visit": visit(c["id"])}
    try:
        case, geo, wind, cand, now, rs = solve(c, rs)
    except services.Upstream as e:
        return {**base, "status": "waiting_for_wind", "message": str(e), "area_km2": None, "cells": [], "best": None, "next": [], "suspects": [], "predictions": [], "wind": None}
    status, area = case.status(); reg = case.region(); top = case.post[reg].max()
    show = status != "not_enough_evidence"; live = not why["historical"]
    sus = []
    if status == "located" and not base["demo"]:   # never name a facility on weak evidence
        pl = [{**p, "x": geo.xy(p["lat"], p["lon"])[0], "y": geo.xy(p["lat"], p["lon"])[1]} for p in services.places(c["lat"], c["lon"])]
        sus = [{k: p[k] for k in ("name", "kind", "lat", "lon", "share")} for p in case.suspects(pl)[:5] if p["share"] >= .02]
    for p in pub:
        p["wind"] = wind_at(wind, p["t"])
    return {**base, "status": status, "message": MESSAGES[status], "paths": paths(wind, [r["t"] for r in used]), "area_km2": round(area, 1), "log_bf": round(case.log_bf, 2),
            "cells": [[*geo.ll(case.grid[i]), round(float(case.post[i] / top), 3)] for i in reg] if show else [],
            "best": geo.ll(case.best()) if show else None,
            "next": [{"lat": geo.ll(cand[i])[0], "lon": geo.ll(cand[i])[1], "gain": round(g, 3), "chance": round(p, 2)} for i, g, p in case.next_checks(cand, now)] if used and live else [],
            "suspects": sus, "predictions": score_predictions(c, rs, geo), "wind": wind_at(wind, now)}


@app.get("/api/health")
def health():
    with store.db.connect() as c:
        c.execute(sa.text("select 1"))
    return {"ok": True, "version": VERSION}


def create(title, lat, lon, seed=None, clock=None, created=None, target="other"):
    near = store.rough if seed is None else lambda v: round(v, 3)
    c = {"id": secrets.token_urlsafe(6), "title": title.strip() or "Unknown smell", "lat": near(lat), "lon": near(lon), "created": created or time.time(), "demo_seed": seed, "clock": clock}
    with store.db.begin() as x:
        x.execute(store.cases.insert().values(**c))
        owner = secrets.token_urlsafe(16)
        x.execute(store.case_meta.insert().values(case_id=c["id"], owner=witness.sha(owner), target=target))
    return c, owner


def must_own(cid, key, what="Only the person who started this case can ask volunteers."):
    m = witness.one(sa.select(store.case_meta).where(store.case_meta.c.case_id == cid))
    if not m or not key or not secrets.compare_digest(m["owner"], witness.sha(key)):
        raise HTTPException(403, what)


@app.post("/api/cases", status_code=201)
def new_case(b: NewCase):
    if b.kind not in KINDS - {"none"}:
        raise HTTPException(422, "Unknown smell type")
    c, owner = create(b.title, b.lat, b.lon, target=b.kind)
    return {"id": c["id"], "owner": owner}


class Near(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    kind: str = "other"


@app.post("/api/near")
def near(b: Near):
    """Live cases about a similar smell within 5 km, so neighbours add to one search instead of starting three.
    The place is used once and not saved. Shows the kind of smell, never the title someone typed."""
    here, C, R = Geo({"lat": b.lat, "lon": b.lon}), store.cases.c, store.reports.c; now = time.time()
    q = (sa.select(C.id, C.lat, C.lon, sa.func.max(R.t).label("last"), sa.func.count().label("answers")).join(store.reports, R.case_id == C.id)
         .where(C.demo_seed.is_(None), sa.func.abs(C.lat - b.lat) < .06, sa.func.abs(C.lon - b.lon) < 6 / here.kx, R.device != "withdrawn").group_by(C.id, C.lat, C.lon).having(sa.func.max(R.t) > now - WINDOW))
    out = []
    for c in witness.many(q):
        km = math.hypot(*here.xy(store.rough(c["lat"]), store.rough(c["lon"]))); target = target_of(c["id"])
        if km <= 5 and matches(b.kind, target):
            out.append({"id": c["id"], "target": target, "km": round(km * 2) / 2, "last": c["last"], "answers": c["answers"]})
    return {"cases": sorted(out, key=lambda c: (-c["answers"], c["km"]))[:3]}


class Spot(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)


@app.post("/api/wind")
def wind_now(b: Spot):
    """This hour's wind at one place, for the report form. The place is rounded to about 1 km and not saved."""
    now = time.time()
    try:
        w = services.wind(b.lat, b.lon, now)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    u, v = float(np.interp(now, w.t, w.u)), float(np.interp(now, w.t, w.v))
    return {"towards": round(math.degrees(math.atan2(u, v))) % 360, "speed": round(math.hypot(u, v), 1)}


class Preview(Spot):
    kind: str = "other"


@app.post("/api/preview")
def preview(b: Preview):
    """For the report form: about how wide the search is, and how wide it would be with this "yes" added. It is for
    the neighbouring search if there is one, else for a new one. Nothing is saved. Only two sizes come back, and the
    likeliest spot of a neighbouring search when its map already shows one."""
    if b.kind not in KINDS - {"none"}:
        raise HTTPException(422, "Unknown smell type")
    found = near(Near(lat=b.lat, lon=b.lon, kind=b.kind))["cases"]
    try:
        if found:
            case, geo, wind, _, now, _ = solve(need(found[0]["id"]))
        else:
            geo, now = Geo({"lat": store.rough(b.lat), "lon": store.rough(b.lon)}), time.time()
            wind = services.wind(geo.lat, geo.lon, now)
            case = Case([], wind, make_grid(0, 0))
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    after = Case(case.reports + [Report(*geo.xy(round(b.lat, 3), round(b.lon, 3)), now, True)], wind, case.grid)
    # The radius of a circle as large as the area that holds 80% of the probability.
    cell = abs(case.grid[1, 0] - case.grid[0, 0]) ** 2
    radius = lambda k: round(math.sqrt(len(k.region()) * cell / math.pi), 1)
    lead = found and case.status()[0] != "not_enough_evidence"
    return {"joining": bool(found), "before_km": radius(case), "after_km": radius(after),
            "peak": [round(v, 3) for v in geo.ll(case.best())] if lead else None}


@app.get("/api/cases/{cid}")
def read_case(cid: str):
    return analyse(need(cid))


@app.post("/api/cases/{cid}/reports", status_code=201)
def new_report(cid: str, b: NewReport):
    c = need(cid)
    if c["demo_seed"] is not None:
        raise HTTPException(400, "This is a simulated case. Use the Ask button.")
    if b.kind not in KINDS:
        raise HTTPException(422, "Unknown smell type")
    if math.hypot(*Geo(c).xy(b.lat, b.lon)) > 12:
        raise HTTPException(422, "You are more than 12 km from this case. Start a new one instead.")
    dev = mark(b.device)

    def rested(x):       # asked again inside the transaction that saves, so a double tap cannot count twice
        last = x.execute(sa.select(sa.func.max(store.reports.c.t)).where(store.reports.c.device == dev, store.reports.c.case_id == cid)).scalar()
        return not last or time.time() - last >= 180
    again = HTTPException(429, "Thanks, you just reported. Try again in three minutes.")
    with store.db.connect() as x:
        if not rested(x):
            raise again
    before = area_now(c)
    saved = store.add_report({"case_id": cid, "t": time.time(), "lat": round(b.lat, 3), "lon": round(b.lon, 3), "smell": b.smell,
                      "kind": b.kind if b.smell else "none", "note": b.note, "device": dev}, first=rested)
    if not saved:
        raise again
    return {**analyse(c), "impact": {"before": before, "after": area_now(c)}}


def mark(device): return hashlib.sha256((SALT + device).encode()).hexdigest()[:24]


class Mine(BaseModel):
    device: Typed = Field(min_length=8, max_length=80)


def forget(cid):
    for k in [k for k in list(_solved) if k[0] == cid]: _solved.pop(k, None)
    frames.cache_clear()


@app.post("/api/cases/{cid}/withdraw")
def withdraw(cid: str, b: Mine):
    """Take back every answer this device gave in this case."""
    c = need(cid)
    if c["demo_seed"] is not None:
        raise HTTPException(400, "This is a simulated case. It holds no real answers.")
    n = store.withdraw(cid, mark(b.device)); forget(cid)
    return {"withdrawn": n, "case": analyse(c)}


@app.post("/api/cases/{cid}/delete")
def delete_case(cid: str, b: Mine, x_owner: str = Header("")):
    """Delete a case for good. Not possible once someone else has answered: their evidence is not ours to remove."""
    c = need(cid); must_own(cid, x_owner, "Only the person who started this case can delete it.")
    if c["demo_seed"] is None and any(r["device"] != mark(b.device) for r in store.answers(cid)):
        raise HTTPException(409, {"code": "others", "text": "Other people have answered, so the case stays. You can still take back your own answers."})
    store.delete_case(cid); forget(cid)
    return {"deleted": True}


class Outcome(BaseModel):
    what: str = Field(pattern="^(sent|found|nothing|stopped)$")


@app.post("/api/cases/{cid}/outcome")
def set_outcome(cid: str, b: Outcome, x_owner: str = Header("")):
    """What happened next, in the words of the person who started the case. A fixed choice, so nobody can be named or blamed."""
    c = need(cid); must_own(cid, x_owner, "Only the person who started this case can say what happened."); O = store.outcomes
    with store.db.begin() as x:
        if not x.execute(O.update().where(O.c.case_id == cid).values(what=b.what, t=time.time())).rowcount:
            x.execute(O.insert().values(case_id=cid, what=b.what, t=time.time()))
    return analyse(c)


# ---- The inspector page: where to look first, and a way to report back ----
class Visit(BaseModel):
    what: str = Field(pattern="^(received|inspected|found|nothing)$")


def inspector_key(cid):
    """Made from the case's own secret, so it needs no storage and cannot be guessed from the case link."""
    m = witness.one(sa.select(store.case_meta.c.owner).where(store.case_meta.c.case_id == cid))
    if not m:
        raise HTTPException(403, {"code": "i_bad", "text": "This inspector link does not work."})
    return hmac.new((SALT + m["owner"]).encode(), b"inspector " + cid.encode(), "sha256").hexdigest()[:24]


def must_inspect(cid, key):
    if not hmac.compare_digest(inspector_key(cid).encode(), key.encode()):
        raise HTTPException(403, {"code": "i_bad", "text": "This inspector link does not work."})


def first_places(c, n=3, apart=1.2):
    """Up to three spots inside the likely area, the most probable first and well apart. Places to look, not suspects."""
    case, geo = solve(c)[:2]; reg = case.region(); out = []
    for i in reg[np.argsort(-case.post[reg])]:
        if all(np.hypot(*(case.grid[i] - case.grid[j])) >= apart for j in out):
            out.append(i)
        if len(out) == n:
            break
    near = lambda i: float(case.post[np.hypot(*(case.grid - case.grid[i]).T) <= 1].sum())
    return [{"lat": geo.ll(case.grid[i])[0], "lon": geo.ll(case.grid[i])[1], "share": round(near(i), 3)} for i in out]


def inspection(c):
    a = analyse(c)
    return {k: a[k] for k in ("id", "lat", "lon", "demo", "now", "as_of", "historical", "target", "status", "area_km2", "cells", "best", "reports", "wind", "used", "outcome", "visit", "suspects")} | {
        "places": first_places(c) if a["best"] else []}


@app.post("/api/cases/{cid}/inspector")
def inspector_link(cid: str, x_owner: str = Header("")):
    need(cid); must_own(cid, x_owner, "Only the person who started this case can invite an inspector.")
    return {"key": inspector_key(cid)}


@app.get("/api/inspect/{cid}")
def read_inspection(cid: str, x_key: str = Header("")):
    c = need(cid); must_inspect(cid, x_key)
    return inspection(c)


@app.post("/api/inspect/{cid}")
def report_visit(cid: str, b: Visit, x_key: str = Header("")):
    """What an inspector found, as a fixed choice, so nobody can be named or blamed."""
    c = need(cid); must_inspect(cid, x_key); last = visit(cid)
    if not last or last["what"] != b.what:
        with store.db.begin() as x:
            x.execute(store.visits.insert().values(case_id=cid, what=b.what, t=time.time()))
    return inspection(c)


def area_now(c):
    """Search area in km2, or None while there is no lead."""
    try:
        case = solve(c)[0]
        status, area = case.status()
        return None if status == "not_enough_evidence" else round(area, 1)
    except services.Upstream:
        return None


# ---- Volunteers and blind questions ----
class Join(BaseModel):
    lat: float | None = Field(None, ge=-85, le=85)
    lon: float | None = Field(None, ge=-180, le=180)
    minutes: int = Field(60, ge=10, le=240)
    lang: str = Field("en", pattern="^(en|es|fr|pt|de|tr|ru|id|ar|zh|ja|ko)$")


class Answer(BaseModel):
    check: str = Field(max_length=40)
    answer: str = Field(pattern="^(yes|no|unsure|away)$")
    kind: str | None = None


@app.post("/api/cases/{cid}/volunteers", status_code=201)
def join(cid: str, b: Join):
    c = need(cid)
    if c["demo_seed"] is None:
        if b.lat is None or b.lon is None:
            raise HTTPException(422, "We need your rough location to know when to ask you.")
        if math.hypot(*Geo(c).xy(b.lat, b.lon)) > 12:
            raise HTTPException(422, "You are more than 12 km from this case.")
    if len(witness.many(sa.select(store.volunteers.c.id).where(store.volunteers.c.case_id == cid))) >= 300:
        raise HTTPException(429, "This case has enough volunteers.")
    token, code = witness.join(cid, None if c["demo_seed"] is not None else b.lat, b.lon, b.minutes, b.lang)
    return {"token": token, "code": code}


def person(token):
    v = witness.by_token(token)
    if not v:
        raise HTTPException(404, "This link is no longer valid. Join again.")
    return v


@app.get("/api/join/{cid}")
def join_info(cid: str):
    """What someone sees before volunteering. No map, no lead, no counts."""
    c = need(cid)
    return {"demo": c["demo_seed"] is not None, "target": target_of(cid), "email": mail.address()}


@app.get("/api/me")
def my_question(x_token: str = Header()):
    v = person(x_token); c = need(v["case_id"]); witness.seen(v["id"]); replace_silent(c)
    k = witness.pending(v["id"])
    done = witness.one(sa.select(store.checks).where(store.checks.c.volunteer_id == v["id"], store.checks.c.state == "answered").order_by(store.checks.c.answered.desc()).limit(1))
    return {"active": not v["stopped"] and v["until"] > time.time(), "until": v["until"], "target": target_of(c["id"]), "demo": c["demo_seed"] is not None, "email_on": bool(v["email"]),
            "question": k and {"id": k["id"], "expires": k["expires"], "card": json.loads(k["snapshot"])["card"]}, "impact": done and json.loads(done["impact"] or "null")}


@app.post("/api/me/answer")
def my_answer(b: Answer, x_token: str = Header()):
    v = person(x_token); c = need(v["case_id"]); target = target_of(c["id"]); kind = b.kind or target
    if kind not in KINDS - {"none"}:
        raise HTTPException(422, "Unknown smell type")
    state, impact = witness.answer(v, b.check, b.answer, kind, "web", Geo(c))
    if state == "closed":
        raise HTTPException(409, "This question has closed. Your answer was not counted.")
    return {"state": state, "impact": impact if matches(kind, target) or b.answer == "no" else None}


@app.post("/api/me/erase")
def my_erase(x_token: str = Header()):
    """Leave, and take back every answer given as this volunteer."""
    v = person(x_token); n = witness.erase(v); forget(v["case_id"])
    return {"withdrawn": n}


@app.post("/api/me/leave")
def my_leave(x_token: str = Header()):
    witness.leave(person(x_token)["id"]); return {"ok": True}


def ask_people(c, n, spare=2):
    """Ask the n available volunteers whose answers should teach us the most."""
    case, geo, _, cand, now, rs = solve(c)
    if not case.reports:
        raise HTTPException(409, "Add the first report before asking volunteers.")
    vs = witness.available(c["id"], demo=c["demo_seed"] is not None); n = min(n, len(vs))
    if not n:
        return 0
    if c["demo_seed"] is not None:      # each phone plays the part of a simulated neighbour
        w, people = world_of(c)
        # Phones that join one after another each get their own place, not one that another phone is still answering for.
        taken = [json.loads(k["snapshot"])["xy"] for k in witness.many(sa.select(store.checks.c.snapshot).where(store.checks.c.case_id == c["id"], store.checks.c.state == "pending"))]
        free = np.array([i for i, p in enumerate(people) if all(np.hypot(p[0] - q[0], p[1] - q[1]) > .15 for q in taken if q)])
        got = case.next_checks(people[free], now, n)
        for v, (i, *_) in zip(vs, got):
            p = people[free[i]]; witness.seal(case, geo, geo.xy(*geo.ll(p)), now, v, c["id"], spare, card=w.smell(*p, now))
        return len(got)
    xy = np.array([geo.xy(v["lat"], v["lon"]) for v in vs]); got = case.next_checks(xy, now, n, apart=.4)
    for i, *_ in got:
        witness.seal(case, geo, xy[i], now, vs[i], c["id"], spare)
    return len(got)


def replace_silent(c):
    """When someone does not reply in time, ask the next best person instead."""
    for k in witness.expire(c["id"]):
        if k["spare"] > 0 and not split(c, store.answers(c["id"]))[2]["historical"]:
            try:
                ask_people(c, 1, k["spare"] - 1)
            except (services.Upstream, HTTPException):
                pass


class AskPeople(BaseModel):
    n: int = Field(1, ge=1, le=5)


@app.post("/api/cases/{cid}/ask", status_code=201)
def ask_volunteers(cid: str, b: AskPeople, x_owner: str = Header("")):
    c = need(cid); must_own(cid, x_owner); replace_silent(c)
    if split(c, store.answers(cid))[2]["historical"]:
        raise HTTPException(409, "This case is over. Start a new one.")
    try:
        n = ask_people(c, b.n)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    if not n:
        if witness.available(cid, demo=c["demo_seed"] is not None):
            raise HTTPException(409, {"code": "too_close", "text": "Every volunteer you can reach is very close to an answer given in the last hour, so asking them would add little. Invite someone farther away, or try again later."})
        raise HTTPException(409, {"code": "none_free", "text": "No volunteer is free right now. Share the volunteer link. Someone already asked can be asked again after an hour."})
    return {"asked": n, **pulse(cid)}


@functools.lru_cache(64)
def windtry(cid, _last, _n, towards, speed):
    c = need(cid); rs = store.answers(cid); used, now, _ = split(c, rs); geo = Geo(c); wind = context(c)[0]
    # The whole wind history is turned and scaled, so that the wind at this moment becomes the chosen one.
    have = wind_at(wind, now)
    u, v = float(np.interp(now, wind.t, wind.u)), float(np.interp(now, wind.t, wind.v))
    if math.hypot(u, v) < 0.2:
        a = math.radians(towards); n = np.ones_like(wind.t)
        new = Wind(wind.t, speed * math.sin(a) * n, speed * math.cos(a) * n)
    else:
        turned = wind.turned(math.radians(have["towards"] - towards)); k = min(10.0, speed / math.hypot(u, v))
        new = Wind(wind.t, turned.u * k, turned.v * k)
    # Real cases are tried with the same blurred places the map shows, so a trial reveals nothing more.
    blur = (lambda x: x) if c["demo_seed"] is not None else store.rough
    case = Case([Report(*geo.xy(blur(r["lat"]), blur(r["lon"])), r["t"], r["smell"]) for r in used], new, make_grid(0, 0))
    status, area = case.status(); reg = case.region(); top = case.post[reg].max(); show = status != "not_enough_evidence"
    return {"status": status, "area_km2": round(area, 1), "best": geo.ll(case.best()) if show else None,
            "cells": [[*geo.ll(case.grid[i]), round(float(case.post[i] / top), 3)] for i in reg] if show else []}


@app.get("/api/cases/{cid}/windtry")
def wind_try(cid: str, towards: float = Query(ge=0, le=360), speed: float = Query(ge=0.5, le=15)):
    """What the map would show if the wind were different. Changes and saves nothing."""
    need(cid); rs = store.answers(cid)
    if not rs:
        raise HTTPException(409, "Nothing to try yet.")
    try:
        return windtry(cid, rs[-1]["id"], len(rs), round(towards), round(speed, 1))
    except services.Upstream as e:
        raise HTTPException(503, str(e))


@app.get("/api/cases/{cid}/pulse")
def pulse(cid: str):
    """Cheap check for changes, so open pages can refresh within seconds."""
    c = need(cid); replace_silent(c)
    with store.db.connect() as x:
        n = x.execute(sa.select(sa.func.count()).select_from(store.reports).where(store.reports.c.case_id == cid)).scalar()
    gone, what, seen = len(store.gone(cid)), outcome(cid), visit(cid)
    # Goes up with every new answer and every one taken back, so one of each is still noticed.
    return {"reports": n - gone, "rev": n + gone, "outcome": what and what["what"], "visit": seen and seen["what"], "witnesses": witnesses(c)}


# ---- Personal forecast and replay ----
class Street(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)


@app.post("/api/cases/{cid}/street")
def street(cid: str, b: Street):
    """Chance of smelling it at one place over the next three hours. Location is used once, not saved."""
    c = need(cid)
    try:
        case, geo, _, _, now, rs = solve(c)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    xy = geo.xy(b.lat, b.lon)
    if math.hypot(*xy) > 14:
        raise HTTPException(422, "That place is too far from this case.")
    if case.status()[0] == "not_enough_evidence" or split(c, rs)[2]["historical"]:
        raise HTTPException(409, "There is no current lead yet, so we cannot say. Check again after more answers.")
    return {"hours": [{"t": now + m * 60, "chance": round(float(case.forecast(np.array([xy]), now + m * 60)[0]), 2)} for m in range(0, 181, 30)]}


@app.get("/api/cases/{cid}/why")
def why_here(cid: str, lat: float | None = None, lon: float | None = None):
    """Which answers point to one place, and which point away. Without a place it looks at the best guess."""
    c = need(cid)
    try:
        case, geo, *_, rs = solve(c)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    if case.status()[0] == "not_enough_evidence":
        raise HTTPException(409, "There is no current lead yet, so we cannot say. Check again after more answers.")
    xy = case.best() if lat is None or lon is None else np.array(geo.xy(lat, lon))
    if not np.abs(xy).max() <= 12:
        raise HTTPException(422, "That place is too far from this case.")
    xy = case.grid[np.hypot(*(case.grid - xy).T).argmin()]
    share, pull = why.pulls(case, xy); used = iter(pull); keep = {r["id"] for r in split(c, rs)[0]}; at = geo.ll(xy)
    # One step for every answer, in the order the page already has them. Answers that are not used say nothing.
    return {"lat": at[0], "lon": at[1], "share": round(share, 2), "pulls": [next(used) if r["id"] in keep else None for r in rs]}


@functools.lru_cache(32)
def frames(cid, _last, _n):
    c = need(cid); rs = store.answers(cid); used, _, _ = split(c, rs); geo = Geo(c); wind = context(c)[0]
    ends = [i + 1 for i in range(len(used)) if i + 1 == len(used) or used[i + 1]["t"] - used[i]["t"] > 60]
    if len(ends) > 12:
        ends = sorted({ends[int(round(q))] for q in np.linspace(0, len(ends) - 1, 12)})
    out = []
    for n in ends:
        case = Case([Report(*geo.xy(r["lat"], r["lon"]), r["t"], r["smell"]) for r in used[:n]], wind, make_grid(0, 0))
        status, area = case.status(); reg = case.region(); top = case.post[reg].max()
        out.append({"n": n, "t": used[n - 1]["t"], "status": status, "area_km2": round(area, 1),
                    "cells": [[*geo.ll(case.grid[i]), round(float(case.post[i] / top), 3)] for i in reg] if status != "not_enough_evidence" else []})
    return out


@app.get("/api/cases/{cid}/replay")
def replay(cid: str):
    """How the belief changed as answers came in."""
    rs = store.answers(cid) if need(cid) else []
    if not rs:
        raise HTTPException(409, "Nothing to replay yet.")
    try:
        return {"frames": frames(cid, rs[-1]["id"], len(rs))}
    except services.Upstream as e:
        raise HTTPException(503, str(e))


@app.post("/api/cases/{cid}/predict", status_code=201)
def predict(cid: str):
    """Seal a forecast of who should smell it next, before anyone does. Later reports confirm or refute it."""
    c = need(cid)
    try:
        case, geo, wind, _, now, rs = solve(c)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    if case.status()[0] == "not_enough_evidence" or split(c, rs)[2]["historical"]:
        raise HTTPException(409, "There is no current lead to predict from.")
    a = np.arange(-9, 9.1, 1.0); x, y = np.meshgrid(a, a); pts = np.c_[x.ravel(), y.ravel()]
    target = now + 3600
    q = case.forecast(pts, target)
    points = json.dumps([[*geo.ll(p), round(float(v), 3)] for p, v in zip(pts, q)])
    d = {"case_id": cid, "made": now, "target": target, "points": points, "after_report": rs[-1]["id"]}
    with store.db.begin() as z:
        z.execute(store.predictions.insert().values(**d, hash=store.digest(d)))
    return analyse(c)


# ---- Simulated case for trying the app without a real smell ----
@app.post("/api/demo", status_code=201)
def demo(seed: int | None = None):
    seed = secrets.randbelow(10**6) if seed is None else seed % 10**6
    c, owner = create("Simulated case", 40.40, -79.92, seed, *hours(), "rotten egg")
    return begin(c, owner)


def hours():
    """The clock and the start of a simulated case, which is already four hours old."""
    now = time.time(); return now, now - 4 * 3600


class Hiding(BaseModel):
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    towards: float | None = Field(None, ge=0, le=360)     # the way the wind blows, in degrees from north


@app.post("/api/demo/hide", status_code=201)
def hide(b: Hiding):
    """A simulated case with the smell where the player put it. The search gets the same answers and wind readings as
    in any other case and is never told the place. The case centre is moved off it at random, so that gives nothing away."""
    seed = secrets.randbelow(10**6); r, a = 6 * math.sqrt(secrets.randbelow(10**6) / 10**6), secrets.randbelow(360_000) / 1000
    here = Geo({"lat": b.lat, "lon": b.lon}); lat, lon = here.ll((r * math.cos(math.radians(a)), r * math.sin(math.radians(a))))
    c, owner = create("Simulated case", max(-85, min(85, lat)), (lon + 540) % 360 - 180, seed, *hours(), "rotten egg")
    x, y = Geo(c).xy(b.lat, c["lon"] + (b.lon - c["lon"] + 540) % 360 - 180)
    with store.db.begin() as z:
        z.execute(store.hidden.insert().values(case_id=c["id"], x=float(x), y=float(y), towards=b.towards))
    return begin(c, owner)


def begin(c, owner):
    """The first eight answers: someone who smells it, and the people nearest to them."""
    w, people = world_of(c); geo = Geo(c)
    first = next((p for p in people if w.smell(*p, c["clock"])), people[0])
    for i in np.argsort(np.hypot(*(people - first).T))[:8]:
        put_sim(c, geo, w, people[i], c["clock"])
    return {**analyse(c), "owner": owner}


def put_sim(c, geo, w, p, t):
    lat, lon = geo.ll(p); s = w.smell(*p, t)
    store.add_report({"case_id": c["id"], "t": t, "lat": lat, "lon": lon, "smell": s, "kind": "rotten egg" if s else "none", "note": "", "device": "simulated"})


def sim_case(cid):
    c = need(cid)
    if c["demo_seed"] is None:
        raise HTTPException(400, "Only simulated cases can do this.")
    return c


@app.post("/api/demo/{cid}/ask")
def ask(cid: str):
    """Send the three most useful questions to simulated volunteers, then let 15 minutes pass."""
    c = sim_case(cid); w, people = world_of(c)
    if c["clock"] - c["created"] > 9 * 3600:
        raise HTTPException(409, "This simulation is over. Start a new one.")
    case, geo, _, cand, now, _ = solve(c)
    for i, *_ in case.next_checks(cand, now):
        put_sim(c, geo, w, people[i], now)
    c["clock"] = now + 900
    with store.db.begin() as x:
        x.execute(store.cases.update().where(store.cases.c.id == cid).values(clock=c["clock"]))
    return analyse(c)


QUESTIONS = 6


class Picks(BaseModel):
    seed: int = Field(ge=0, lt=10**6)
    picks: list[int] = Field(max_length=QUESTIONS)


@functools.lru_cache(64)
def frozen(seed):
    """A frozen moment: everyone's answer is fixed in advance, so player and app face identical people."""
    w = World(np.random.default_rng(seed), hours=6); T = 4 * 3600.0
    people = np.random.default_rng(seed + 1).uniform(-9, 9, (150, 2))
    ans = [w.report(*p, T) for p in people]
    first = next((i for i, a in enumerate(ans) if a.smell), 0)
    start = [int(i) for i in np.argsort(np.hypot(*(people - people[first]).T))[:8]]
    return w, people, ans, start, [], make_grid(0, 0), T, threading.Lock()


def puzzle(seed, asked=QUESTIONS):
    """The frozen moment and the app's own questions. They are worked out one for each question the player asks,
    so that the game opens at once. The result is the same as working them all out first."""
    w, people, ans, start, chosen, grid, T, lock = frozen(seed)
    with lock:
        while len(chosen) < asked:
            left = [i for i in range(150) if i not in start + chosen]
            chosen.append(left[Case([ans[i] for i in start + chosen], w.measured, grid).next_checks(people[left], T, 1)[0][0]])
        return w, people, ans, start, chosen[:asked], grid, T


@app.post("/api/challenge")
def challenge(b: Picks):
    """Player and app each ask six people. Stateless: the same seed always gives the same puzzle."""
    w, people, ans, start, chosen, grid, T = puzzle(b.seed, len(b.picks)); geo = Geo({"lat": 40.40, "lon": -79.92})
    if len(set(b.picks)) != len(b.picks) or any(not 0 <= i < 150 or i in start for i in b.picks):
        raise HTTPException(422, "Pick six different people.")
    show = lambda i: {"i": i, "smell": ans[i].smell}
    u, v = float(np.interp(T, w.measured.t, w.measured.u)), float(np.interp(T, w.measured.t, w.measured.v))
    out = {"seed": b.seed, "people": [geo.ll(p) for p in people], "start": [show(i) for i in start], "picks": [show(i) for i in b.picks], "left": QUESTIONS - len(b.picks),
           "wind": {"speed": round(math.hypot(u, v), 1), "towards": round(math.degrees(math.atan2(u, v)) % 360)}}
    if not out["left"]:
        def result(extra):
            c = Case([ans[i] for i in start + extra], w.measured, grid)
            return {"guess": geo.ll(c.best()), "error_km": round(float(np.hypot(*(c.best() - w.source))), 1)}
        out.update(you=result(b.picks), app={**result(chosen), "picks": [show(i) for i in chosen]}, source=geo.ll(w.source))
    return out


def future_json(case, geo, xy, t):
    f = futures(case, xy, t); out = {"centre": geo.ll(f["centre"]), "p_yes": round(f["p_yes"], 3), "spot": geo.ll(xy)}
    for k in ("before", "yes", "no"):
        v, post = f[k], f["posts"][k]; top = post[v["cells"]].max()
        out[k] = {"best": geo.ll(v["best"]), "area_km2": round(v["area"], 1), "support": round(v["support"], 3), "moved_km": round(v["moved"], 2),
                  "cells": [[*geo.ll(case.grid[i]), round(float(post[i] / top), 3)] for i in v["cells"]]}
    return out


@app.get("/api/cases/{cid}/futures")
def case_futures(cid: str, lat: float, lon: float):
    """What a yes or a no from this spot would do to the map. Changes nothing."""
    c = need(cid)
    try:
        case, geo, _, _, now, rs = solve(c)
    except services.Upstream as e:
        raise HTTPException(503, str(e))
    xy = geo.xy(lat, lon)
    if not rs or not math.hypot(*xy) <= 14:       # also refuses a place that is not a number
        raise HTTPException(422, "That spot cannot be tested.")
    if c["demo_seed"] is None and case.status()[0] == "not_enough_evidence":
        raise HTTPException(409, "There is no lead to test yet. More answers are needed first.")
    return future_json(case, geo, np.array(xy), now)


class OneMore(BaseModel):
    seed: int = Field(ge=0, lt=10**6)
    pick: int | None = Field(None, ge=0, lt=150)
    reveal: bool = False


@functools.lru_cache(64)
def one_more_case(seed):
    w, people, ans, start, chosen, grid, T = puzzle(seed); known = start + chosen
    case = Case([ans[i] for i in known], w.measured, grid)
    left = [i for i in range(150) if i not in known]
    q = test_lead(case, people[left], T)
    return case, known, (left[q[0]["i"]] if q else left[0])


@app.post("/api/one-more")
def one_more(b: OneMore):
    """14 answers are in. Ask one more person. Both futures are shown before the reply."""
    w, people, ans, *_, T = puzzle(b.seed); case, known, app_pick = one_more_case(b.seed); geo = Geo({"lat": 40.40, "lon": -79.92})
    if b.pick in known:
        raise HTTPException(422, "That person already answered.")
    u, v = float(np.interp(T, w.measured.t, w.measured.u)), float(np.interp(T, w.measured.t, w.measured.v))
    near = np.hypot(*(case.grid - case.best()).T) <= 2
    f0 = {"centre": geo.ll(case.best()), "before": {"best": geo.ll(case.best()), "area_km2": round(len(case.region()) * .25, 1), "support": round(float(case.post[near].sum()), 3), "moved_km": 0,
          "cells": [[*geo.ll(case.grid[i]), round(float(case.post[i] / case.post.max()), 3)] for i in case.region()]}}
    out = {"seed": b.seed, "people": [geo.ll(p) for p in people], "known": [{"i": i, "smell": ans[i].smell} for i in known], "start": f0, "path": next(iter(paths(w.measured, [T]).values())),
           "wind": {"speed": round(math.hypot(u, v), 1), "towards": round(math.degrees(math.atan2(u, v)) % 360)}}
    if b.pick is not None:
        out["you"] = {"i": b.pick, **future_json(case, geo, people[b.pick], T)}
        out["app"] = {"i": app_pick, **future_json(case, geo, people[app_pick], T)}
        if b.reveal:
            out["answers"] = {"you": ans[b.pick].smell, "app": ans[app_pick].smell}
            out["source"] = geo.ll(w.source); out["lead_error_km"] = round(float(np.hypot(*(case.best() - w.source))), 1)
    return out


@app.get("/api/demo/{cid}/reveal")
def reveal(cid: str):
    c = sim_case(cid); w, _ = world_of(c); geo = Geo(c); case = solve(c)[0]
    lat, lon = geo.ll(w.source)
    return {"lat": lat, "lon": lon, "error_km": round(float(np.hypot(*(case.best() - w.source))), 1)}


def sketch(a):
    """A small, printable map: shaded area, blurred answers, scale bar."""
    if not a["reports"]:
        return ""
    geo = Geo(a); X = lambda lon: 260 + geo.xy(0, lon)[0] * 20; Y = lambda lat: 260 - geo.xy(lat, 0)[1] * 20
    mark = lambda r: f'<rect x="{X(r["lon"]) - 5:.0f}" y="{Y(r["lat"]) - 5:.0f}" width="10" height="10" fill="#D13B27" stroke="#17191A"/>' if r["smell"] else f'<circle cx="{X(r["lon"]):.0f}" cy="{Y(r["lat"]):.0f}" r="5.5" fill="#FAF7F0" stroke="#17191A" stroke-width="2"/>'
    cells = "".join(f'<rect x="{X(o) - 5:.0f}" y="{Y(l) - 5:.0f}" width="10" height="10" fill="#D13B27" fill-opacity="{.06 + .3 * p:.2f}"/><rect x="{X(o) - 5:.0f}" y="{Y(l) - 5:.0f}" width="10" height="10" fill="url(#h)" fill-opacity="{.35 + .65 * p:.2f}"/>' for l, o, p in a["cells"])
    dots = "".join(mark(r) for r in a["reports"] if r["used"])
    grid = "".join(f'<path d="M{v} 0v520M0 {v}h520" stroke="#6F7D75" stroke-width=".5" opacity=".5"/>' for v in range(60, 520, 100))
    return f'<svg viewBox="0 0 520 520" role="img" aria-label="Map sketch of answers and the most likely area"><defs><pattern id="h" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M.5 0v5" stroke="#D13B27"/></pattern></defs><rect x=".5" y=".5" width="519" height="519" fill="#F4EFE4" stroke="#17191A"/>{grid}{cells}{dots}<path d="M20 495v6h40v-6" fill="none" stroke="#17191A" stroke-width="1.5"/><text x="20" y="488" font-size="14">2 km</text><path d="M497 58V34m-6 9 6-9 6 9" fill="none" stroke="#17191A" stroke-width="1.5"/><text x="492" y="28" font-size="15">N</text></svg><p class=small>Red square: smelled it. Open circle: clear air. Hatched: most likely area. {"Real answers are blurred to about 500 m." if not a["demo"] else ""}</p>'


@app.get("/case/{cid}/evidence", response_class=HTMLResponse)
def evidence(cid: str):
    c = need(cid); a = analyse(c); rs = store.answers(cid); e = html.escape; w = a["witnesses"]
    when = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%d %b %Y %H:%M UTC")
    yes = sum(r["smell"] for r in a["reports"] if r["used"]); hashes = seals(c, rs)
    body = "".join(f"<tr><td>{when(r['t'])}</td><td>{r['lat']:.3f}, {r['lon']:.3f}</td><td>{'Smell: ' + e(r['kind']) if r['smell'] else 'No smell'}{'' if r['used'] else ' (not used)'}</td><td><code>{h}</code></td></tr>" for r, h in zip(a["reports"], hashes))
    sus = "".join(f"<li>{e(s['name'])} ({e(s['kind'].replace('_', ' '))}): {s['share']:.0%} of the probability falls within 1 km</li>" for s in a["suspects"]) or "<li>No mapped facility stands out.</li>"
    preds = "".join(f"<li>Sealed {when(p['made'])} for {when(p['target'])} (seal {p['seal']}): {p['matched']} of {p['checked']} later reports matched.</li>" for p in a["predictions"])
    card = f"<li>{w['asked']} volunteers were asked without being shown the map: {w['answered']} answered, {w['no_reply']} did not reply, {w['not_sure']} were not sure or had left.</li>" if w["asked"] else ""
    if w["asked"] and w["answered"] < 10:
        card += f"<li>Forecast score appears after 10 answers ({w['answered']} so far).</li>"
    elif w["answered"]:
        card += f"<li>Average forecast error: {w['ours']} for WhiffTrace, {w['simple']} for simply guessing the share of yeses so far. Lower is better.</li>"
    where = f"Centre of the most likely area: {a['best'][0]:.4f}, {a['best'][1]:.4f}. The area holding 80% of the model's belief covers {a['area_km2']} km²." if a["best"] else "No location is given, because the evidence is not strong enough. The answers below still show when and where the smell was noticed."
    out = [f"{a['older']} older than six hours"] * bool(a["older"]) + [f"{a['other_smell']} about a different smell"] * bool(a["other_smell"])
    span = f"Answers used were given between {when(min(r['t'] for r in a['reports'] if r['used']))} and {when(max(r['t'] for r in a['reports'] if r['used']))}." if a["used"] else ""
    back = f" {a['withdrawn']} answers were taken back by the people who gave them and are not shown." if a["withdrawn"] else ""
    after = f"<h2>What happened next</h2><p>{OUTCOMES[a['outcome']['what']]} Noted {when(a['outcome']['t'])} by the person who started this case. WhiffTrace has not checked it.</p>" if a["outcome"] else ""
    if a["visit"]:
        after += f"<h2>Reported back</h2><p>{VISITS[a['visit']['what']]} Noted {when(a['visit']['t'])} by someone with the inspector link. WhiffTrace has not checked who they are.</p>"
    sim = "<p class=warn>SIMULATED CASE. Not a real event. Do not submit.</p>" if a["demo"] else ""
    return f"""<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Evidence: {e(c['title'])}</title>
<link rel=stylesheet href="{ASSETS}/report.css">{sim}<h1>{e(c['title'])}</h1><p class=small>Case {e(cid)}. Generated {when(time.time())}.{' This is a past case; the finding is as of ' + when(a['as_of']) + '.' if a['historical'] else ''}</p><button onclick="print()">Print or save as PDF</button>
<h2>Request</h2><p>Residents ask the responsible environmental authority to monitor or inspect the area below. {span} {a['used']} answers were used, {yes} with a smell and {a['used'] - yes} without.{' Left out: ' + ', '.join(out) + '.' if out else ''}</p>
<h2>Finding</h2><p>{e(a['message'])} {where}</p>{sketch(a)}<h2>Mapped facilities nearby</h2><ul>{sus}</ul><p>This shows where to look. It does not show that any facility is responsible.</p>
<h2>Predictions made in advance</h2><ul>{card}{preds or ('' if card else '<li>None sealed.</li>')}</ul>
{after}<h2>Answers</h2><p>Record chain: {'intact' if a['chain_ok'] else 'BROKEN, records were changed'}.{back} <a href="answers.csv">Download the answers (CSV)</a></p><table><tr><th>Time<th>Approx. place<th>Answer<th>Seal</tr>{body}</table>
<h2>Method and limits</h2><p>Air is traced backwards along hourly wind (Open-Meteo, CC BY 4.0) from every answer. Bayesian inference combines smell and no-smell answers, allowing 5% false alarms and 15% misses. One wind is assumed for the whole area; hills, tall stacks and several sources at once can mislead it. "No smell" does not mean the air is safe. Facility data © OpenStreetMap contributors.</p></html>"""


@app.get("/case/{cid}/answers.csv")
def answers_csv(cid: str):
    """The same answers as in the report, for a spreadsheet. Places are blurred, and typed notes are left out."""
    c = need(cid); a = analyse(c); out = io.StringIO(); w = csv.writer(out)
    w.writerow(["time_utc", "approx_lat", "approx_lon", "smell", "kind", "used", "seal", "simulated"])
    for r, h in zip(a["reports"], seals(c, store.answers(cid))):
        w.writerow([datetime.fromtimestamp(r["t"], timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), f"{r['lat']:.3f}", f"{r['lon']:.3f}", "yes" if r["smell"] else "no", r["kind"], "yes" if r["used"] else "no", h, "yes" if a["demo"] else "no"])
    return Response(out.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="whifftrace-{c["id"]}.csv"'})


def page(name):
    text = (STATIC / name).read_text("utf-8").replace('="./', f'="{ASSETS}/')
    return HTMLResponse(text, headers={"Cache-Control": "no-cache"})


class GZipText(GZipMiddleware):
    """Compress pages, scripts and data. The map archive is read in byte ranges, so it must go out untouched."""
    async def __call__(self, scope, receive, send):
        packed = scope["type"] == "http" and not scope["path"].endswith((".pmtiles", ".woff2"))
        await (super().__call__ if packed else self.app)(scope, receive, send)


app.add_middleware(GZipText, minimum_size=1000)
# Only needed when the pages are hosted somewhere else, for example on Cloudflare Pages. Comma-separated addresses.
if os.getenv("WEB_ORIGINS"):
    app.add_middleware(CORSMiddleware, allow_origins=[x.strip() for x in os.environ["WEB_ORIGINS"].split(",") if x.strip()], allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Owner", "X-Token", "X-Key"])


@app.middleware("http")
async def revalidate_static(request, call_next):
    """An address with the version in it always holds the same file, so it can be kept for good. For any other static
    address, caches must ask whether the file changed before using it."""
    r = await call_next(request)
    if request.url.path.startswith("/static/"):
        r.headers["Cache-Control"] = "public, max-age=31536000, immutable" if request.url.path.startswith(ASSETS + "/") and r.status_code in (200, 206) else "no-cache"
    return r


@app.get("/v/{cid}")
def volunteer_page(cid: str): return page("volunteer.html")


@app.get("/privacy")
def privacy_page(): return page("index.html")


@app.get("/")
def home(): return page("index.html")


@app.get("/poster/{cid}")
def poster_page(cid: str): return page("poster.html")


@app.get("/inspect/{cid}")
def inspect_page(cid: str): return page("inspect.html")


@app.get("/sw.js")
def worker():
    """The alert helper. It has to sit at the root, or it could not reach the volunteer page."""
    return Response((STATIC / "sw.js").read_bytes(), media_type="text/javascript", headers={"Cache-Control": "no-cache"})


mimetypes.add_type("application/manifest+json", ".webmanifest")
app.mount(ASSETS, StaticFiles(directory=STATIC), name="assets")
app.mount("/static", StaticFiles(directory=STATIC), name="static")
