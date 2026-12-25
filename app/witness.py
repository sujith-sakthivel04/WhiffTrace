"""Real people: who can answer, who should be asked, and what we predicted before asking.

Rules that keep the evidence honest
* Only people who said they are willing AND can be reached right now are asked.
* The prediction is sealed BEFORE the question goes out. New reports never change it.
* The person sees only the question: no map, no prediction, no other answers.
* Silence, "not sure" and "I've left" are never counted as "no smell".
* One question gives at most one answer, whichever of web or email arrives first.
"""
import hashlib, json, secrets, time
import numpy as np
import sqlalchemy as sa
from . import store
from .questions import futures

V, K = store.volunteers, store.checks
OPEN_FOR = 10 * 60        # a question is open for ten minutes
REST = 3600               # nobody is asked twice within an hour
PRESENT = 90              # without email, their page must have been open in the last 90 seconds
MOST = 3                  # nor more than three times per case

sha = lambda s: hashlib.sha256(s.encode()).hexdigest()


def one(q):
    with store.db.connect() as c:
        r = c.execute(q).mappings().first()
        return dict(r) if r else None


def many(q):
    with store.db.connect() as c:
        return [dict(r) for r in c.execute(q).mappings()]


def join(case_id, lat, lon, minutes, lang):
    token, code = secrets.token_urlsafe(16), secrets.token_hex(4).upper()
    # 0.005 degrees is roughly 500 m: enough for the map, not enough to find a home.
    lat, lon = (None, None) if lat is None else (round(round(lat / .005) * .005, 3), round(round(lon / .005) * .005, 3))
    with store.db.begin() as c:
        c.execute(V.insert().values(case_id=case_id, token=sha(token), code=code, lat=lat, lon=lon, until=time.time() + minutes * 60, lang=lang, stopped=False, seen=time.time()))
    return token, code


def by_token(token):
    return one(sa.select(V).where(V.c.token == sha(token)))


def seen(vid):
    with store.db.begin() as c:
        c.execute(V.update().where(V.c.id == vid).values(seen=time.time()))


def leave(vid):
    """Stop asking this person and forget where and who they are."""
    with store.db.begin() as c:
        c.execute(V.update().where(V.c.id == vid).values(stopped=True, email=None, lat=None, lon=None))
        c.execute(K.update().where(K.c.volunteer_id == vid, K.c.state == "pending").values(state="away"))


def erase(v):
    """Leave, and also take back every answer this person gave."""
    leave(v["id"]); n = store.withdraw(v["case_id"], "volunteer-" + str(v["id"]))
    with store.db.begin() as c:
        for k in c.execute(sa.select(K.c.id, K.c.snapshot).where(K.c.volunteer_id == v["id"])).mappings().all():
            c.execute(K.update().where(K.c.id == k["id"]).values(snapshot=json.dumps({**json.loads(k["snapshot"]), "xy": None}, sort_keys=True)))
    return n


def forget_old():
    """Drop email addresses and places a day after someone's availability ended."""
    with store.db.begin() as c:
        c.execute(V.update().where(V.c.until < time.time() - 86400, sa.or_(V.c.stopped == sa.false(), V.c.lat.is_not(None), V.c.email.is_not(None))).values(email=None, lat=None, lon=None, stopped=True))


def available(case_id, demo=False):
    now, rest, most = time.time(), 0 if demo else REST, 10 if demo else MOST     # practice phones can go again
    busy = {}
    for k in many(sa.select(K.c.volunteer_id, K.c.made, K.c.state).where(K.c.case_id == case_id)):
        busy.setdefault(k["volunteer_id"], []).append(k)
    ok = lambda v: len(busy.get(v["id"], [])) < most and all(k["state"] != "pending" and now - k["made"] >= rest for k in busy.get(v["id"], []))
    return [v for v in reachable(case_id) if ok(v)]


def reachable(case_id):
    now = time.time()
    return [v for v in many(sa.select(V).where(V.c.case_id == case_id, V.c.stopped == sa.false(), V.c.until > now)) if v["email"] or now - (v["seen"] or 0) < PRESENT]


def recently_answered(case_id, demo=False):
    """True when people can be reached, but every one of them has replied too recently to be asked again."""
    here = reachable(case_id)
    if not here or available(case_id, demo):
        return False
    done = {k["volunteer_id"] for k in many(sa.select(K.c.volunteer_id).where(K.c.case_id == case_id, K.c.state.in_(("answered", "unsure"))))}
    return all(v["id"] in done and not pending(v["id"]) for v in here)


def seal(case, geo, xy, t, volunteer, case_id, spare, card=None):
    """Write down what each answer would mean, then queue the question."""
    now, yes, n = time.time(), sum(r.smell for r in case.reports), len(case.reports)
    snap = {"case": case_id, "volunteer": volunteer["id"], "observed_at": t, "xy": [round(float(v), 3) for v in xy], "reports": n,
            "revision": store.digest([[r.x, r.y, r.t, bool(r.smell)] for r in case.reports]),
            "p_yes": round(float(case.forecast(np.array([xy]), t)[0]), 4), "p_simple": round((yes + 1) / (n + 2), 4), "card": card, "futures": None}
    if case.status()[0] != "not_enough_evidence":
        f = futures(case, xy, t)
        snap["futures"] = {k: {"support": round(f[k]["support"], 4), "area": f[k]["area"], "moved": round(f[k]["moved"], 2)} for k in ("before", "yes", "no")}
    row = {"id": secrets.token_urlsafe(9), "case_id": case_id, "volunteer_id": volunteer["id"], "made": now, "expires": now + OPEN_FOR, "snapshot": json.dumps(snap, sort_keys=True),
           "seal": store.digest(snap), "state": "pending", "spare": spare, "mail": "queued" if volunteer["email"] else None}
    with store.db.begin() as c:
        c.execute(K.insert().values(**row))
    return row


def pending(vid):
    return one(sa.select(K).where(K.c.volunteer_id == vid, K.c.state == "pending", K.c.expires >= time.time()))


def expire(case_id):
    """Close unanswered questions. Returns the ones this call closed, so only one caller replaces them."""
    out = []
    for k in many(sa.select(K).where(K.c.case_id == case_id, K.c.state == "pending", K.c.expires < time.time())):
        with store.db.begin() as c:
            if c.execute(K.update().where(K.c.id == k["id"], K.c.state == "pending").values(state="expired")).rowcount:
                out.append(k)
    return out


def answer(volunteer, check_id, word, kind, channel, geo):
    """Accept one answer. Returns 'accepted', 'noted' (not evidence) or 'closed'."""
    k = one(sa.select(K).where(K.c.id == check_id, K.c.volunteer_id == volunteer["id"]))
    now = time.time()
    if not k:
        return "closed", None
    snap = json.loads(k["snapshot"])
    open_ = sa.and_(K.c.id == check_id, K.c.state == "pending", K.c.expires >= now)
    close = lambda **v: (lambda c: c.execute(K.update().where(open_).values(answered=now, channel=channel, **v)).rowcount == 1)
    if word in ("unsure", "away"):
        with store.db.begin() as c:
            done = close(state=word)(c)
        if done and word == "away":
            leave(volunteer["id"])
        return ("noted" if done else "closed"), None
    smell = word == "yes"; f = snap["futures"]
    impact = None if not f or kind is None else {"before": f["before"]["area"], "after": f["yes" if smell else "no"]["area"]}
    lat, lon = geo.ll(snap["xy"])
    # Demo cases run on their own clock; live answers are stamped with the time they arrived.
    t = snap["observed_at"] if snap["card"] is not None else now
    row = store.add_report({"case_id": k["case_id"], "t": t, "lat": lat, "lon": lon, "smell": smell, "kind": (kind or "other") if smell else "none", "note": "",
                            "device": "volunteer-" + str(volunteer["id"])}, first=close(state="answered", smell=smell, impact=json.dumps(impact)))
    return ("accepted", impact) if row else ("closed", None)


def scorecard(case_id):
    """How the sealed predictions did, against simply guessing the share of yeses so far."""
    ks = many(sa.select(K).where(K.c.case_id == case_id)); done = [k for k in ks if k["state"] == "answered"]
    mean = lambda key: round(float(np.mean([(json.loads(k["snapshot"])[key] - k["smell"]) ** 2 for k in done])), 3) if done else None
    count = lambda s: sum(k["state"] == s for k in ks)
    return {"asked": len(ks), "answered": len(done), "waiting": count("pending"), "no_reply": count("expired"), "not_sure": count("unsure") + count("away"),
            "ours": mean("p_yes"), "simple": mean("p_simple")}
