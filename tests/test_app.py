import os, pathlib, posixpath, re, tempfile, time
os.environ["DATABASE_URL"] = "sqlite:///" + tempfile.mkdtemp() + "/t.db"
import numpy as np
import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from app import mail, main, services, store, witness
from app.engine import Case, Report, Wind, make_grid

cl = TestClient(main.app)
EAST = lambda now: Wind([now - 86400, now + 86400], [2, 2], [0, 0])   # blowing towards the east


def test_source_is_upwind():
    w = EAST(0); g = make_grid(0, 0)
    reps = [Report(3, y, 0, abs(y) < 1) for y in (-4, -3, -2, -.5, 0, .5, 2, 3, 4)]
    assert Case(reps, w, g).best()[0] < 3
    k = main.Case(reps, w, g).post
    assert k[g[:, 0] < 3].sum() > .85


def test_no_smell_answers_shrink_the_area():
    w = EAST(0); g = make_grid(0, 0); yes = [Report(3, y, 0, True) for y in (-.3, 0, .3)]
    a = Case(yes, w, g); b = Case(yes + [Report(-2, y, 0, False) for y in (-.5, 0, .5)], w, g)
    assert len(b.region()) < len(a.region())


def test_everyone_smells_it_is_not_a_location():
    rng = np.random.default_rng(1)
    reps = [Report(*rng.uniform(-9, 9, 2), 0, bool(rng.random() < .5)) for _ in range(24)]
    assert Case(reps, EAST(0), make_grid(0, 0)).status()[0] == "not_enough_evidence"


def test_wind_direction_convention(monkeypatch):
    class R:
        def raise_for_status(self): pass
        def json(self): return {"hourly": {"time": [0, 3600], "wind_speed_10m": [2, 2], "wind_direction_10m": [270, 270]}}
    services._cache.clear(); monkeypatch.setattr(services.httpx, "get", lambda *a, **k: R())
    w = services.wind(1, 1, time.time())          # from the west = blows to the east
    assert w.u[0] == pytest.approx(2) and w.v[0] == pytest.approx(0, abs=1e-9)
    services._cache.clear()


def test_live_case(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    monkeypatch.setattr(services, "places", lambda *a: [{"name": "<b>Plant</b>", "kind": "works", "lat": 11.0, "lon": 77.0}])
    cid = cl.post("/api/cases", json={"title": "<script>x</script>", "lat": 11, "lon": 77}).json()["id"]
    body = lambda i, y, s: {"lat": 11 + y / 110.57, "lon": 77 + 3 / 109.3, "smell": s, "kind": "burning", "device": f"device-{i:04}"}
    for i, y in enumerate((-4, -3, -2, -.5, 0, .5, 2, 3, 4)):
        r = cl.post(f"/api/cases/{cid}/reports", json=body(i, y, abs(y) < 1)); assert r.status_code == 201
    assert r.json()["chain_ok"] and r.json()["next"]
    assert "device" not in r.text
    assert cl.post(f"/api/cases/{cid}/reports", json=body(0, 0, True)).status_code == 429
    assert cl.post(f"/api/cases/{cid}/reports", json={**body(99, 0, True), "lat": 20}).status_code == 422
    page = cl.get(f"/case/{cid}/evidence").text
    assert "<script>x" not in page and "<b>Plant" not in page
    with store.db.begin() as c:
        c.execute(sa.update(store.reports).where(store.reports.c.case_id == cid, store.reports.c.lat > 11).values(smell=False))
    assert cl.get(f"/api/cases/{cid}").json()["chain_ok"] is False


def test_wind_outage_keeps_reports(monkeypatch):
    def down(*a): raise services.Upstream("down")
    monkeypatch.setattr(services, "wind", down)
    cid = cl.post("/api/cases", json={"lat": 11, "lon": 77}).json()["id"]
    r = cl.post(f"/api/cases/{cid}/reports", json={"lat": 11, "lon": 77, "smell": True, "device": "abcdefgh"})
    assert r.json()["status"] == "waiting_for_wind" and len(r.json()["reports"]) == 1


def test_demo_runs_and_prediction_is_scored():
    a = cl.post("/api/demo?seed=7").json(); cid = a["id"]
    for _ in range(5): a = cl.post(f"/api/demo/{cid}/ask").json()
    p = cl.post(f"/api/cases/{cid}/predict")
    if p.status_code == 201:
        for _ in range(5): a = cl.post(f"/api/demo/{cid}/ask").json()
        assert a["predictions"][0]["checked"] > 0
    assert cl.get(f"/api/demo/{cid}/reveal").json()["error_km"] >= 0


def test_exact_location_never_leaves_the_server(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    cid = cl.post("/api/cases", json={"lat": 11.0168445, "lon": 76.9558321}).json()["id"]
    r = cl.post(f"/api/cases/{cid}/reports", json={"lat": 11.0168445, "lon": 76.9558321, "smell": True, "device": "abcdefgh"})
    assert r.status_code == 201
    for text in (r.text, cl.get(f"/api/cases/{cid}").text, cl.get(f"/case/{cid}/evidence").text):
        assert "11.0168" not in text and "76.9558" not in text
        assert "11.017" not in text and "76.956" not in text   # a real place is never shown closer than about 500 m
    case = r.json(); assert (case["lat"], case["lon"]) == (11.015, 76.955)


def test_nobody_is_asked_twice_in_an_hour():
    a = cl.post("/api/demo?seed=12").json()
    for _ in range(4): a = cl.post(f"/api/demo/{a['id']}/ask").json()
    old = [(r["lat"], r["lon"]) for r in a["reports"] if a["now"] - r["t"] < 3600]
    assert len(old) == len(set(old))


def test_one_repeated_nose_cannot_locate():
    reps = [Report(3, 0, i * 60, True) for i in range(12)] + [Report(3, y, 0, False) for y in (-3, -2, 2, 3)]
    assert Case(reps, EAST(0), make_grid(0, 0)).status()[0] != "located"


def test_challenge_is_fair_and_hides_the_answer():
    a = cl.post("/api/challenge", json={"seed": 5, "picks": []}).json()
    assert "source" not in a and "app" not in a
    free = [i for i in range(150) if i not in {p["i"] for p in a["start"]}]
    b = cl.post("/api/challenge", json={"seed": 5, "picks": free[:6]}).json()
    same = cl.post("/api/challenge", json={"seed": 5, "picks": [p["i"] for p in b["app"]["picks"]]}).json()
    assert same["you"]["error_km"] == b["app"]["error_km"]
    assert cl.post("/api/challenge", json={"seed": 5, "picks": [free[0]] * 2}).status_code == 422


def test_futures_are_consistent_and_change_nothing():
    a = cl.post("/api/demo?seed=11").json(); cid = a["id"]
    for _ in range(2): a = cl.post(f"/api/demo/{cid}/ask").json()
    n = a["next"][0]; f = cl.get(f"/api/cases/{cid}/futures", params={"lat": n["lat"], "lon": n["lon"]}).json()
    # Averaging the two futures by their chances must give back today's belief.
    assert f["p_yes"] * f["yes"]["support"] + (1 - f["p_yes"]) * f["no"]["support"] == pytest.approx(f["before"]["support"], abs=.01)
    assert len(cl.get(f"/api/cases/{cid}").json()["reports"]) == len(a["reports"])


def test_one_more_hides_replies_until_revealed():
    a = cl.post("/api/one-more", json={"seed": 36}).json(); known = {p["i"] for p in a["known"]}
    assert len(known) == 14
    pick = next(i for i in range(150) if i not in known)
    b = cl.post("/api/one-more", json={"seed": 36, "pick": pick}).json()
    assert not {"answers", "source", "lead_error_km"} & set(b)
    assert "answers" in cl.post("/api/one-more", json={"seed": 36, "pick": pick, "reveal": True}).json()
    assert cl.post("/api/one-more", json={"seed": 36, "pick": next(iter(known))}).status_code == 422


def test_challenge_question_matches_full_recalculation():
    from app.questions import challenge, branch, inside
    from app.main import puzzle
    w, people, ans, start, chosen, grid, T = puzzle(36)
    c = Case([ans[i] for i in start + chosen], w.measured, grid); left = [i for i in range(150) if i not in start + chosen]
    q = challenge(c, people[left], T)[0]; near = inside(c, c.best())
    for smell, want in ((True, q["support_yes"]), (False, q["support_no"])):
        assert branch(c, q["xy"], T, smell).post[near].sum() == pytest.approx(want, abs=1e-5)


# ---- Volunteers, blind questions and email ----
def live(monkeypatch, kind="burning"):
    monkeypatch.setattr(services, "wind", lambda *a, w=EAST(time.time()): w); monkeypatch.setattr(services, "places", lambda *a: [])
    c = cl.post("/api/cases", json={"lat": 11, "lon": 77, "kind": kind}).json()
    cl.post(f"/api/cases/{c['id']}/reports", json={"lat": 11, "lon": 77 + 3 / 109.3, "smell": True, "kind": kind, "device": "first-device"})
    return c["id"], {"x-owner": c["owner"]}


def volunteer(cid, y=0, **k):
    v = cl.post(f"/api/cases/{cid}/volunteers", json={"lat": 11 + y / 110.57, "lon": 77 + 3 / 109.3, **k}).json()
    return v, {"x-token": v["token"]}


def test_blind_question_from_start_to_finish(monkeypatch):
    cid, own = live(monkeypatch); v, me = volunteer(cid, 2)
    assert cl.post(f"/api/cases/{cid}/ask", json={}).status_code == 403          # not the owner
    assert cl.post(f"/api/cases/{cid}/ask", json={}, headers=own).json()["asked"] == 1
    r = cl.get("/api/me", headers=me); q = r.json()["question"]
    assert not {"p_yes", "futures", "best", "cells", "lat"} & set(r.text.replace('"', " ").split())   # nothing that leads the witness
    before = cl.get(f"/api/cases/{cid}/pulse").json()["reports"]
    assert cl.post("/api/me/answer", json={"check": q["id"], "answer": "no"}, headers=me).json()["state"] == "accepted"
    assert cl.post("/api/me/answer", json={"check": q["id"], "answer": "yes"}, headers=me).status_code == 409
    p = cl.get(f"/api/cases/{cid}/pulse").json()
    assert p["reports"] == before + 1 and p["witnesses"]["answered"] == 1 and p["witnesses"]["ours"] is not None
    assert cl.post(f"/api/cases/{cid}/ask", json={}, headers=own).status_code == 409   # resting for an hour


def test_not_sure_and_silence_are_never_a_no(monkeypatch):
    cid, own = live(monkeypatch); _, a = volunteer(cid, 2); _, b = volunteer(cid, -2)
    cl.post(f"/api/cases/{cid}/ask", json={"n": 1}, headers=own)
    who = a if cl.get("/api/me", headers=a).json()["question"] else b; other = b if who is a else a
    with store.db.begin() as c: c.execute(store.checks.update().where(store.checks.c.case_id == cid).values(expires=time.time() - 1))
    p = cl.get(f"/api/cases/{cid}/pulse").json()
    assert p["reports"] == 1 and p["witnesses"]["no_reply"] == 1
    q = cl.get("/api/me", headers=other).json()["question"]                       # the next person was asked instead
    assert q and cl.post("/api/me/answer", json={"check": q["id"], "answer": "unsure"}, headers=other).json()["state"] == "noted"
    assert cl.get(f"/api/cases/{cid}/pulse").json()["reports"] == 1


def test_closed_page_means_not_available(monkeypatch):
    cid, own = live(monkeypatch); volunteer(cid, 2)
    with store.db.begin() as c: c.execute(store.volunteers.update().where(store.volunteers.c.case_id == cid).values(seen=time.time() - 200))
    assert cl.post(f"/api/cases/{cid}/ask", json={}, headers=own).status_code == 409


def test_sealed_prediction_survives_new_reports(monkeypatch):
    cid, own = live(monkeypatch); volunteer(cid, 2); cl.post(f"/api/cases/{cid}/ask", json={}, headers=own)
    get = lambda: witness.one(sa.select(store.checks).where(store.checks.c.case_id == cid))
    k = get(); cl.post(f"/api/cases/{cid}/reports", json={"lat": 11.02, "lon": 77, "smell": False, "device": "second-device"})
    import json
    assert get()["snapshot"] == k["snapshot"] and store.digest(json.loads(k["snapshot"])) == k["seal"]


class FakeAgentboxd:
    """Speaks the documented HTTP routes. Redelivers anything that is not acknowledged."""
    def __init__(self): self.sent, self.queue, self.keys = [], [], set()
    def mail(self, who, text, **k): self.queue.append({"id": f"m{len(self.queue)}-{time.time_ns()}", "from": who, "extracted_text": text, "labels": [], **k})
    def __call__(self, req):
        import httpx, json
        assert req.headers["authorization"] == "Bearer mr_test"
        body = json.loads(req.content or b"{}"); path = req.url.path
        if path == "/v1/inboxes": return httpx.Response(200, json={"id": "box", "address": "nose@agentboxd.test"})
        if path.endswith("/send"):
            if req.headers["idempotency-key"] not in self.keys: self.sent.append(body)
            self.keys.add(req.headers["idempotency-key"]); return httpx.Response(202, json={"status": "queued"})
        if path.endswith("/claim"): return httpx.Response(200, json={"data": [{"lease_id": "L", "message": m} for m in self.queue], "paused": False})
        if path.endswith("/ack"): self.queue = [m for m in self.queue if m["id"] != path.split("/")[3]]; return httpx.Response(200, json={})
        return httpx.Response(200, json={})


def test_email_round_trip(monkeypatch):
    import httpx
    fake = FakeAgentboxd(); monkeypatch.setattr(mail, "client", mail.Agentboxd("mr_test", transport=httpx.MockTransport(fake)))
    geo, target = lambda i: main.Geo(main.need(i)), main.target_of; step = lambda: mail.step(geo, target)
    cid, own = live(monkeypatch); v, me = volunteer(cid, 2)
    fake.mail("Asha <asha@example.com>", "JOIN " + v["code"]); fake.mail("eve@example.com", "join " + v["code"])
    assert step() == ["joined", "bad code"] and not fake.queue
    with store.db.begin() as c: c.execute(store.volunteers.update().where(store.volunteers.c.case_id == cid).values(seen=0))   # page closed: email still reaches her
    cl.post(f"/api/cases/{cid}/ask", json={}, headers=own); step(); step()
    assert len(fake.sent) == 1 and fake.sent[0]["to"] == "asha@example.com" and "burning" in fake.sent[0]["text"]
    fake.mail("asha@example.com", "maybe later\n> YES"); fake.mail("mallory@example.com", "YES"); fake.mail("asha@example.com", "NO", auto_reply=True); fake.mail("asha@example.com", "NO", labels=["dmarc-fail"])
    assert step() == ["unclear", "no open question", "ignored", "ignored"]
    q = cl.get("/api/me", headers=me).json()["question"]["id"]
    fake.mail("asha@example.com", "No.\n\nOn Thu, WhiffTrace wrote:\n> YES or NO"); fake.mail("asha@example.com", "NO")
    assert step() == ["accepted", "no open question"]
    assert cl.post("/api/me/answer", json={"check": q, "answer": "yes"}, headers=me).status_code == 409
    assert cl.get(f"/api/cases/{cid}/pulse").json()["reports"] == 2
    assert "asha@example.com" not in cl.get(f"/api/cases/{cid}").text + cl.get(f"/case/{cid}/evidence").text
    fake.mail("asha@example.com", "STOP"); step()
    assert witness.by_token(v["token"])["email"] is None


def test_reply_words():
    for text, want in {"YES": "yes", " yes!! ": "yes", "இல்லை": "no", "हाँ": "yes", "not sure": "unsure", "yes but only a bit": None, "> yes": None, "": None, "join ABCD1234": ("join", "ABCD1234")}.items():
        assert mail.read_reply(text) == want, text


def test_web_and_email_race_counts_once(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    cid, own = live(monkeypatch); v, me = volunteer(cid, 2); cl.post(f"/api/cases/{cid}/ask", json={}, headers=own)
    p = witness.by_token(v["token"]); k = witness.pending(p["id"]); geo = main.Geo(main.need(cid))
    with ThreadPoolExecutor(4) as pool: got = list(pool.map(lambda ch: witness.answer(p, k["id"], "no", "burning", ch, geo)[0], ["web", "email", "web", "email"]))
    assert sorted(got) == ["accepted", "closed", "closed", "closed"] and cl.get(f"/api/cases/{cid}").json()["chain_ok"]


def test_a_different_smell_is_kept_apart(monkeypatch):
    cid, _ = live(monkeypatch, "burning")
    send = lambda d, k: cl.post(f"/api/cases/{cid}/reports", json={"lat": 11, "lon": 77, "smell": True, "kind": k, "device": d}).json()
    assert send("dev-sewage", "sewage")["other_smell"] == 1 and send("dev-burn2", "burning")["used"] == 2


def test_old_case_is_history_but_keeps_its_result(monkeypatch):
    cid, own = live(monkeypatch); now = time.time()
    monkeypatch.setattr(services, "wind", lambda *a, w=EAST(now): w)
    for y in (-4, -3, -2, -.5, 0, .5, 2, 3, 4):
        store.add_report({"case_id": cid, "t": now, "lat": 11 + y / 110.57, "lon": 77 + 3 / 109.3, "smell": abs(y) < 1, "kind": "burning", "note": "", "device": "x"})
    fresh = cl.get(f"/api/cases/{cid}").json(); monkeypatch.setattr(main.time, "time", lambda: now + 7 * 3600)
    old = cl.get(f"/api/cases/{cid}").json()
    assert old["historical"] and old["area_km2"] == fresh["area_km2"] and not old["next"]
    assert "past case" in cl.get(f"/case/{cid}/evidence").text
    assert cl.post(f"/api/cases/{cid}/street", json={"lat": 11, "lon": 77}).status_code == 409


def test_weak_case_gives_no_preview(monkeypatch):
    cid, _ = live(monkeypatch); n = cl.get(f"/api/cases/{cid}").json()["next"][0]
    assert cl.get(f"/api/cases/{cid}/futures", params={"lat": n["lat"], "lon": n["lon"]}).status_code == 409


def test_phone_joins_simulation_street_and_replay():
    a = cl.post("/api/demo?seed=11").json(); cid, own = a["id"], {"x-owner": a["owner"]}
    for _ in range(4): cl.post(f"/api/demo/{cid}/ask")
    v = cl.post(f"/api/cases/{cid}/volunteers", json={}).json(); me = {"x-token": v["token"]}
    assert cl.post(f"/api/cases/{cid}/ask", json={}, headers=own).json()["asked"] == 1
    q = cl.get("/api/me", headers=me).json()["question"]; assert q["card"] in (True, False)
    assert cl.post("/api/me/answer", json={"check": q["id"], "answer": "yes" if q["card"] else "no"}, headers=me).status_code == 200
    f = cl.get(f"/api/cases/{cid}/replay").json()["frames"]; b = cl.get(f"/api/cases/{cid}").json()
    assert f[-1]["area_km2"] == b["area_km2"] and f[-1]["n"] == len(b["reports"]) and len(b["paths"]) >= 4
    h = cl.post(f"/api/cases/{cid}/street", json={"lat": 40.4, "lon": -79.92}).json()["hours"]
    assert len(h) == 7 and all(0 <= x["chance"] <= 1 for x in h)


def test_start_case_when_wind_is_down(monkeypatch):
    def down(*a): raise services.Upstream("Wind data is unavailable right now.")
    monkeypatch.setattr(services, "wind", down)
    r = cl.post("/api/cases", json={"title": "Smell", "lat": 12, "lon": 78, "kind": "burning"})
    assert r.status_code == 201
    cid = r.json()["id"]
    body = {"lat": 12, "lon": 78, "smell": True, "kind": "burning", "device": "device-first"}
    r = cl.post(f"/api/cases/{cid}/reports", json=body)
    assert r.status_code == 201 and r.json()["status"] == "waiting_for_wind" and r.json()["message"]
    assert len(r.json()["reports"]) == 1
    # A retry after a lost reply must say why, so the page can load the saved case instead.
    r = cl.post(f"/api/cases/{cid}/reports", json=body)
    assert r.status_code == 429 and isinstance(r.json()["detail"], str)


def test_new_deploys_are_not_hidden_by_caches():
    cid = cl.post("/api/demo").json()["id"]
    linked = []
    for path in ("/", f"/v/{cid}", f"/case/{cid}/evidence"):
        r = cl.get(path)
        links = re.findall(r'(?:src|href)="(/static/[^"]+)"', r.text)
        assert links and all(x.startswith(main.ASSETS + "/") for x in links), path
        linked += links
    # Files loaded by other files must be relative, so they inherit the versioned address.
    for f in main.STATIC.rglob("*"):
        if f.suffix not in (".js", ".css") or "vendor" in f.parts:
            continue
        text = f.read_text("utf-8")
        assert "/static/" not in text, f.name
        if f.suffix == ".css":
            here = main.ASSETS + "/" + f.relative_to(main.STATIC).parent.as_posix()
            linked += [posixpath.normpath(posixpath.join(here, u)) for u in re.findall(r"url\(([^)]+)\)", text) if not u.strip("'\"").startswith("data:")]
    for x in linked + [main.ASSETS + "/pittsburgh.json"]:
        got = cl.get(x)
        assert got.status_code == 200 and got.headers["cache-control"] == "no-cache", x
    assert cl.get("/").headers["cache-control"] == "no-cache"


def test_asking_says_why_nobody_can_be_asked(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    r = cl.post("/api/cases", json={"title": "Smell", "lat": 13, "lon": 79, "kind": "burning"}).json()
    cid, owner = r["id"], {"x-owner": r["owner"]}
    cl.post(f"/api/cases/{cid}/reports", json={"lat": 13, "lon": 79, "smell": True, "kind": "burning", "device": "device-close"})
    ask = lambda: cl.post(f"/api/cases/{cid}/ask", json={"n": 1}, headers=owner)
    assert ask().json()["detail"]["code"] == "none_free"
    v = cl.post(f"/api/cases/{cid}/volunteers", json={"lat": 13, "lon": 79}).json()
    assert v["token"] and cl.get(f"/api/cases/{cid}/pulse").json()["witnesses"]["available"] == 1
    assert ask().json()["detail"]["code"] == "too_close"
    cl.post(f"/api/cases/{cid}/volunteers", json={"lat": 13.02, "lon": 79})
    assert ask().status_code == 201


def test_every_language_has_every_line():
    import json
    src = pathlib.Path(main.__file__).parent.parent / "web"
    words = {f.stem: json.loads(f.read_text("utf-8")) for f in (src / "src" / "locales").glob("*.json")}
    assert set(words) == {"en", "es", "fr", "pt", "ar", "zh"}
    slots = lambda s: sorted(re.findall(r"\{(\w)\}", s))
    for lang, w in words.items():
        assert set(w) == set(words["en"]) and set(w["k"]) == set(words["en"]["k"]), lang
        assert all(v and slots(v) == slots(words["en"][k]) for k, v in w.items() if k != "k"), lang
    code = "".join((src / x).read_text("utf-8") for x in ("src/main.js", "src/volunteer.js", "src/i18n.js", "index.html", "volunteer.html"))
    used = set(re.findall(r"""(?:\bt\('|data-[tl]=")(\w+)""", code))
    assert len(used) > 50 and used <= set(words["en"]), used - set(words["en"])
    # Every language the pages offer must be accepted when a volunteer joins.
    assert all(main.Join(lang=x).lang == x for x in words)


def test_the_built_pages_match_the_budget():
    """The first download stays small, the map engine waits, and only one language is fetched."""
    first = re.findall(r'(?:src|href)="\./(assets/[^"]+\.js)"', (main.STATIC / "index.html").read_text("utf-8"))
    code = {f: (main.STATIC / f).read_text("utf-8") for f in first}
    assert first and sum(len(x) for x in code.values()) < 90_000 and not any("maplibregl" in x for x in code.values())
    assert len(list((main.STATIC / "assets").glob("??-*.js"))) == 6
    css = "".join(f.read_text("utf-8") for f in (main.STATIC / "assets").glob("*.css") if "engine" not in f.name)
    # The 3D terraces wait with the map engine, and only one of deck.gl's layers comes along.
    engine = "".join(f.read_text("utf-8") for f in (main.STATIC / "assets").glob("engine-*.js"))
    assert "PolygonLayer" in engine and not any("PolygonLayer" in x for x in code.values())
    assert not any(x in engine for x in ("ScatterplotLayer", "TextLayer", "ColumnLayer", "GeoJsonLayer")) and len(engine) < 1_650_000
    assert "backdrop-filter" not in css and "#F4EFE4".lower() in css.lower()
    # All three looks are in the page, and Light is what a new visitor gets.
    page = (main.STATIC / "index.html").read_text("utf-8")
    assert 'data-theme="light"' in page and all(f'value="{x}"' in page for x in ("light", "dark", "print"))
    assert all(f"[data-theme={x}]" in css.replace('"', "") for x in ("light", "dark", "print"))


def test_map_archive_is_sent_in_parts():
    r = cl.get(main.ASSETS + "/pittsburgh.pmtiles", headers={"Range": "bytes=0-6", "Accept-Encoding": "gzip"})
    assert r.status_code == 206 and r.content == b"PMTiles" and "content-encoding" not in r.headers


def test_recent_answer_is_not_nobody_and_score_waits_for_ten(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    r = cl.post("/api/cases", json={"title": "Smell", "lat": 14, "lon": 80, "kind": "burning"}).json()
    cid, owner = r["id"], {"x-owner": r["owner"]}
    cl.post(f"/api/cases/{cid}/reports", json={"lat": 14, "lon": 80, "smell": True, "kind": "burning", "device": "device-recent"})
    state = lambda: cl.get(f"/api/cases/{cid}/pulse").json()["witnesses"]
    assert not state()["recent"]
    me = {"x-token": cl.post(f"/api/cases/{cid}/volunteers", json={"lat": 14.02, "lon": 80}).json()["token"]}
    assert cl.post(f"/api/cases/{cid}/ask", json={"n": 1}, headers=owner).status_code == 201
    assert not state()["recent"]                      # waiting for a reply is not "answered"
    q = cl.get("/api/me", headers=me).json()["question"]
    cl.post("/api/me/answer", json={"check": q["id"], "answer": "no"}, headers=me)
    assert state()["recent"] and state()["available"] == 0
    page = cl.get(f"/case/{cid}/evidence").text
    assert "Forecast score appears after 10 answers (1 so far)" in page and "Average forecast error" not in page
