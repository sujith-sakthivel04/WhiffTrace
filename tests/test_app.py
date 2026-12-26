import json, os, pathlib, posixpath, re, tempfile, time
os.environ["DATABASE_URL"] = os.getenv("TEST_DATABASE_URL") or "sqlite:///" + tempfile.mkdtemp() + "/t.db"
import numpy as np
import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient
from app import guard, mail, main, services, store, witness
from app.engine import Case, Report, Wind, exposure, make_grid, p_smell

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
        assert got.status_code == 200 and "immutable" in got.headers["cache-control"], x
    assert cl.get("/static/pittsburgh.json").headers["cache-control"] == "no-cache" and "immutable" not in cl.get(main.ASSETS + "/none.js").headers["cache-control"]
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
    assert set(words) == {"en", "es", "fr", "pt", "de", "tr", "ru", "id", "ar", "zh", "ja", "ko"}
    slots = lambda s: sorted(re.findall(r"\{(\w)\}", s))
    for lang, w in words.items():
        assert set(w) == set(words["en"]) and set(w["k"]) == set(words["en"]["k"]), lang
        assert all(v and slots(v) == slots(words["en"][k]) for k, v in w.items() if k != "k"), lang
    code = "".join((src / x).read_text("utf-8") for x in ("src/main.js", "src/volunteer.js", "src/i18n.js", "src/poster.js", "src/guide.js", "src/room.js", "src/city.js", "src/progress.js", "src/inspect.js", "src/tour.js", "src/game.js", "src/lab.js", "src/wheel.js", "src/follow.js", "src/replay.js", "src/proof.js", "src/extras.js", "src/mapui.js", "src/shell.js", "index.html", "volunteer.html", "poster.html", "inspect.html"))
    used = set(re.findall(r"""(?:\bt\('|data-[tl]=")(\w+)""", code))
    assert len(used) > 50 and used <= set(words["en"]), used - set(words["en"])
    # Every language the pages offer must be accepted when a volunteer joins.
    assert all(main.Join(lang=x).lang == x for x in words)


def test_the_built_pages_match_the_budget():
    """The first download stays small, the map engine waits, and only one language is fetched."""
    first = re.findall(r'(?:src|href)="\./(assets/[^"]+\.js)"', (main.STATIC / "index.html").read_text("utf-8"))
    code = {f: (main.STATIC / f).read_text("utf-8") for f in first}
    assert first and sum(len(x) for x in code.values()) < 90_000 and not any("maplibregl" in x for x in code.values())
    assert len(list((main.STATIC / "assets").glob("??-*.js"))) == 12
    css = "".join(f.read_text("utf-8") for f in (main.STATIC / "assets").glob("*.css") if "engine" not in f.name)
    # The 3D terraces wait with the map engine, and only one of deck.gl's layers comes along.
    engine = "".join(f.read_text("utf-8") for f in (main.STATIC / "assets").glob("engine-*.js"))
    assert "PolygonLayer" in engine and not any("PolygonLayer" in x for x in code.values())
    assert not any(x in engine for x in ("ScatterplotLayer", "TextLayer", "ColumnLayer", "GeoJsonLayer")) and len(engine) < 1_650_000
    # The outer shells are glass. Survey Print sets the blur to none, and nothing else in the sheets blurs again.
    assert "backdrop-filter:var(--blur)" in css and "--blur:none" in css and css.count("backdrop-filter:blur") == 0 and "#F4EFE4".lower() in css.lower()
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


# ---- Limits, privacy and what happens after a case ----
def open_case(monkeypatch, kind="burning", lat=11.0, lon=77.0):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time())); monkeypatch.setattr(services, "places", lambda *a: [])
    c = cl.post("/api/cases", json={"lat": lat, "lon": lon, "kind": kind}).json()
    return c["id"], {"X-Owner": c["owner"]}


def reply(cid, who, smell=True, lat=11.0, lon=77.0):
    return cl.post(f"/api/cases/{cid}/reports", json={"lat": lat, "lon": lon, "smell": smell, "kind": "burning", "device": "phone-of-" + who})


def test_one_visitor_cannot_flood_but_others_are_untouched():
    me, other = {"CF-Connecting-IP": "8.8.4.4"}, {"CF-Connecting-IP": "9.9.9.9"}; bad = {"seed": 1, "picks": [999]}
    codes = [cl.post("/api/challenge", json=bad, headers=me).status_code for _ in range(401)]
    assert codes[0] == 422 and codes[399] == 422 and codes[400] == 429
    r = cl.post("/api/challenge", json=bad, headers=me)
    assert int(r.headers["Retry-After"]) > 0 and r.json()["detail"]["code"] == "too_many"
    assert cl.post("/api/challenge", json=bad, headers=other).status_code == 422
    assert cl.get("/api/health", headers=me).status_code == 200                    # reading is never blocked
    assert guard.too_many("x", "POST", "/api/cases", now=0) == 0
    assert guard.visitor(type("R", (), {"headers": {}, "client": type("C", (), {"host": "10.0.0.5"})})) is None   # only a proxy is visible: nobody is limited


def test_large_bodies_and_browser_headers():
    r = cl.post("/api/near", content=b"x" * 30_000, headers={"Content-Type": "application/json"})
    assert r.status_code == 413
    for path in ("/", "/privacy", "/api/health", "/api/cases/none"):
        h = cl.get(path).headers
        assert h["X-Content-Type-Options"] == "nosniff" and "frame-ancestors 'self'" in h["Content-Security-Policy"]


def test_errors_give_a_reference_and_no_details(monkeypatch):
    def boom(*a): raise RuntimeError("secret detail")
    monkeypatch.setattr(main, "analyse", boom); cid = cl.post("/api/cases", json={"lat": 1, "lon": 1}).json()["id"]
    r = TestClient(main.app, raise_server_exceptions=False).get(f"/api/cases/{cid}")
    assert r.status_code == 500 and r.json()["detail"]["ref"] and "secret" not in r.text


def test_wind_outage_uses_the_last_forecast(monkeypatch):
    class R:
        def raise_for_status(self): pass
        def json(self): return {"hourly": {"time": [0, 3600], "wind_speed_10m": [2, 2], "wind_direction_10m": [270, 270]}}
    calls = []
    def down(*a, **k): calls.append(1); raise services.httpx.ConnectError("down")
    services._cache.clear(); services._down.clear(); since = time.time()
    monkeypatch.setattr(services.httpx, "get", lambda *a, **k: R()); w = services.wind(5, 5, since); key = next(iter(services._cache))
    monkeypatch.setattr(services.httpx, "get", down); services._cache[key] = (time.time() - 3600, w)
    assert services.wind(5, 5, since) is w and services.wind(5, 5, since) is w and len(calls) == 1      # one try a minute, not one per visitor
    services._cache[key] = (time.time() - 7 * 3600, w)
    with pytest.raises(services.Upstream): services.wind(5, 5, since)
    services._cache.clear(); services._down.clear()


def test_public_seal_does_not_give_away_the_place(monkeypatch):
    cid, _ = open_case(monkeypatch); reply(cid, "ann", lat=11.0123, lon=77.0456)
    raw = store.answers(cid)[0]; page = cl.get(f"/case/{cid}/evidence").text + cl.get(f"/case/{cid}/answers.csv").text
    assert raw["hash"][:12] not in page and main.seals(store.get_case(cid), [raw])[0] in page


def test_answers_can_be_taken_back(monkeypatch):
    cid, _ = open_case(monkeypatch); reply(cid, "ann", lat=11.0123); reply(cid, "bob", False); before = cl.get(f"/api/cases/{cid}/pulse").json()["rev"]
    r = cl.post(f"/api/cases/{cid}/withdraw", json={"device": "phone-of-ann"}).json()
    assert r["withdrawn"] == 1 and len(r["case"]["reports"]) == 1 and r["case"]["chain_ok"] and r["case"]["withdrawn"] == 1
    old = next(x for x in store.rows(store.reports, cid) if x["id"] in store.gone(cid))
    assert old["lat"] is None and old["lon"] is None and old["device"] == "withdrawn"
    p = cl.get(f"/api/cases/{cid}/pulse").json()
    assert p["rev"] > before and p["rev"] == cl.get(f"/api/cases/{cid}").json()["rev"] and p["reports"] == 1
    assert cl.post(f"/api/cases/{cid}/withdraw", json={"device": "phone-of-ann"}).json()["withdrawn"] == 0
    assert reply(cid, "cat").json()["chain_ok"] and "1 answers were taken back" in cl.get(f"/case/{cid}/evidence").text
    with store.db.begin() as c:      # changing an answer that still counts is still noticed
        c.execute(sa.update(store.reports).where(store.reports.c.case_id == cid, store.reports.c.lat.is_not(None)).values(smell=False))
    assert cl.get(f"/api/cases/{cid}").json()["chain_ok"] is False


def test_volunteer_can_erase_everything(monkeypatch):
    cid, own = open_case(monkeypatch); reply(cid, "ann")
    tok = {"X-Token": cl.post(f"/api/cases/{cid}/volunteers", json={"lat": 11.03, "lon": 77.03}).json()["token"]}
    cl.get("/api/me", headers=tok); assert cl.post(f"/api/cases/{cid}/ask", json={"n": 1}, headers=own).status_code == 201
    q = cl.get("/api/me", headers=tok).json()["question"]["id"]; cl.post("/api/me/answer", json={"check": q, "answer": "no"}, headers=tok)
    assert len(store.answers(cid)) == 2 and cl.post("/api/me/erase", headers=tok).json()["withdrawn"] == 1 and len(store.answers(cid)) == 1
    k = witness.one(sa.select(store.checks).where(store.checks.c.id == q)); v = witness.one(sa.select(store.volunteers).where(store.volunteers.c.id == k["volunteer_id"]))
    assert '"xy": null' in k["snapshot"] and v["lat"] is None and v["stopped"]


def test_a_case_can_be_deleted_only_while_it_is_yours_alone(monkeypatch):
    cid, own = open_case(monkeypatch); reply(cid, "ann"); me = {"device": "phone-of-ann"}
    assert cl.post(f"/api/cases/{cid}/delete", json=me).status_code == 403
    reply(cid, "bob"); assert cl.post(f"/api/cases/{cid}/delete", json=me, headers=own).status_code == 409
    cl.post(f"/api/cases/{cid}/withdraw", json={"device": "phone-of-bob"})
    assert cl.post(f"/api/cases/{cid}/delete", json=me, headers=own).json()["deleted"]
    assert cl.get(f"/api/cases/{cid}").status_code == 404 and not store.rows(store.reports, cid)


def test_neighbours_find_a_live_case_nearby(monkeypatch):
    cid, _ = open_case(monkeypatch, lat=21, lon=31); look = lambda **k: [c["id"] for c in cl.post("/api/near", json={"lat": 21.02, "lon": 31.02, "kind": "burning", **k}).json()["cases"]]
    assert look() == []                                      # nothing has been answered there yet
    reply(cid, "ann", lat=21, lon=31)
    assert look() == [cid] and look(kind="sewage") == [] and look(lat=21.2) == [] and look(kind="other") == [cid]
    r = cl.post("/api/near", json={"lat": 21.02, "lon": 31.02}); assert set(r.json()["cases"][0]) == {"id", "target", "km", "last", "answers"}
    with store.db.begin() as c: c.execute(sa.update(store.reports).where(store.reports.c.case_id == cid).values(t=time.time() - 7 * 3600))
    assert look() == []
    cl.post("/api/demo?seed=3"); assert cl.post("/api/near", json={"lat": 40.4, "lon": -79.92}).json()["cases"] == []   # never a simulated one


def test_outcome_is_a_fixed_choice_by_the_starter(monkeypatch):
    cid, own = open_case(monkeypatch); reply(cid, "ann")
    assert cl.post(f"/api/cases/{cid}/outcome", json={"what": "found"}).status_code == 403
    assert cl.post(f"/api/cases/{cid}/outcome", json={"what": "Factory X did it"}, headers=own).status_code == 422
    cl.post(f"/api/cases/{cid}/outcome", json={"what": "sent"}, headers=own)
    assert cl.post(f"/api/cases/{cid}/outcome", json={"what": "found"}, headers=own).json()["outcome"]["what"] == "found"
    page = cl.get(f"/case/{cid}/evidence").text; assert "found a source" in page and "has not checked it" in page


def test_places_are_forgotten_without_email():
    with store.db.begin() as c: c.execute(store.volunteers.insert().values(case_id="old", token="t-old", code="c-old", lat=1, lon=1, until=time.time() - 90000, stopped=False))
    witness.forget_old(); assert witness.one(sa.select(store.volunteers).where(store.volunteers.c.token == "t-old"))["lat"] is None


def test_salt_survives_a_restart():
    assert store.keep("device_salt", lambda: "new") == store.keep("device_salt", lambda: "newer") != "new"


def test_poster_worker_and_install_files():
    cid = cl.post("/api/demo?seed=133").json()["id"]
    page = cl.get(f"/poster/{cid}"); assert page.status_code == 200 and "noindex" in page.text
    # The poster is built from what a volunteer may know. It must not learn the lead or the answers.
    assert set(cl.get(f"/api/join/{cid}").json()) == {"demo", "target", "email"}
    w = cl.get("/sw.js"); assert w.status_code == 200 and "javascript" in w.headers["content-type"] and w.headers["cache-control"] == "no-cache"
    assert "fetch" not in w.text            # it never stores or serves pages, so nobody gets stuck on an old version
    m = re.search(r'rel="manifest" href="([^"]+)"', cl.get("/").text)[1]; r = cl.get(m)
    assert r.headers["content-type"].startswith("application/manifest+json")
    for i in r.json()["icons"]: assert cl.get(posixpath.join(posixpath.dirname(m), i["src"])).status_code == 200


def test_a_volunteer_can_join_in_every_language():
    names = {f.stem for f in (pathlib.Path(__file__).parents[1] / "web/src/locales").glob("*.json")}
    allowed = main.Join.model_json_schema()["properties"]["lang"]["pattern"]
    assert names == set(allowed.strip("^$()").split("|"))


def test_inspector_page_needs_its_key_and_takes_fixed_choices(monkeypatch):
    monkeypatch.setattr(services, "places", lambda *a: [])
    d = cl.post("/api/demo?seed=133").json(); cid = d["id"]; own = {"X-Owner": d["owner"]}
    for _ in range(3):
        cl.post(f"/api/demo/{cid}/ask", json={})
    page = cl.get(f"/inspect/{cid}"); assert page.status_code == 200 and "noindex" in page.text
    assert cl.post(f"/api/cases/{cid}/inspector", json={}).status_code == 403
    key = cl.post(f"/api/cases/{cid}/inspector", json={}, headers=own).json()["key"]; head = {"X-Key": key}
    assert key not in cl.get(f"/api/cases/{cid}").text and d["owner"] != key
    other = cl.post("/api/demo?seed=134").json()["id"]
    for path, h in ((cid, {}), (cid, {"X-Key": "é".encode()}), (other, head)):
        r = cl.get(f"/api/inspect/{path}", headers=h); assert r.status_code == 403 and r.json()["detail"]["code"] == "i_bad"
    i = cl.get(f"/api/inspect/{cid}", headers=head).json(); assert 1 <= len(i["places"]) <= 3
    # Places to look first lie inside the shown area and apart from each other, most likely first.
    cells = [(c[0], c[1]) for c in i["cells"]]
    km = lambda a, b: np.hypot((a[0] - b[0]) * 110.57, (a[1] - b[1]) * 111.32 * np.cos(np.radians(a[0])))
    spots = [(p["lat"], p["lon"]) for p in i["places"]]
    assert all(min(km(s, c) for c in cells) < .5 and 0 < p["share"] <= 1 for s, p in zip(spots, i["places"]))
    assert all(km(a, b) > 1.1 for n, a in enumerate(spots) for b in spots[:n])
    say = lambda w, h=head: cl.post(f"/api/inspect/{cid}", json={"what": w}, headers=h)
    assert say("received", {}).status_code == 403 and say("the factory did it").status_code == 422
    assert cl.get(f"/api/cases/{cid}/pulse").json()["visit"] is None
    assert say("received").json()["visit"]["what"] == "received" and say("nothing").status_code == 200
    assert cl.get(f"/api/cases/{cid}/pulse").json()["visit"] == "nothing" and cl.get(f"/api/cases/{cid}").json()["visit"]["what"] == "nothing"
    assert "has not checked who they are" in cl.get(f"/case/{cid}/evidence").text
    # People who may be asked learn nothing from any of this.
    assert set(cl.get(f"/api/join/{cid}").json()) == {"demo", "target", "email"}
    store.delete_case(cid)
    with store.db.connect() as x:
        assert not x.execute(sa.select(store.visits).where(store.visits.c.case_id == cid)).all()


def test_phones_in_the_live_room_each_get_their_own_place():
    d = cl.post("/api/demo?seed=133").json(); cid = d["id"]; own = {"X-Owner": d["owner"]}; spots = []
    for n in range(1, 8):
        assert cl.post(f"/api/cases/{cid}/volunteers", json={"minutes": 60}).status_code == 201
        w = cl.post(f"/api/cases/{cid}/ask", json={"n": 1}, headers=own).json()["witnesses"]; assert w["here"] == n
    with store.db.connect() as x:
        spots = [tuple(json.loads(s)["xy"]) for s, in x.execute(sa.select(store.checks.c.snapshot).where(store.checks.c.case_id == cid))]
    assert len(spots) >= 7 and len(set(spots)) == len(spots)


def test_why_here_matches_leaving_each_answer_out():
    from app import why
    d = cl.post("/api/demo?seed=135").json(); cid = d["id"]
    assert cl.get(f"/api/cases/{cid}/why").status_code == 409          # nothing to explain while there is no lead
    for _ in range(3): d = cl.post(f"/api/demo/{cid}/ask", json={}).json()
    c = store.get_case(cid); case, geo, wind, *_ = main.solve(c); xy = case.best()
    whole, without = why.shares(case, xy); near = np.hypot(*(case.grid - xy).T) <= why.NEAR
    assert abs(whole - case.post[near].sum()) < 1e-9
    for i in range(0, len(case.reports), 4):     # the short way must give what solving again without that answer gives
        again = Case(case.reports[:i] + case.reports[i + 1:], wind, case.grid)
        assert abs(without[i] - again.post[near].sum()) < 1e-6
    w = cl.get(f"/api/cases/{cid}/why").json(); assert len(w["pulls"]) == len(d["reports"]) and set(w["pulls"]) <= {-2, -1, 0, 1, 2}
    assert sum(w["pulls"]) > 0 and set(w) == {"lat", "lon", "share", "pulls"}
    away = cl.get(f"/api/cases/{cid}/why?lat={w['lat'] - .06}&lon={w['lon']}").json(); assert away["share"] < w["share"] and sum(away["pulls"]) < sum(w["pulls"])
    assert cl.get(f"/api/cases/{cid}/why?lat=10&lon=10").status_code == 422 and cl.get(f"/api/cases/{cid}/why?lat=nan&lon=1").status_code == 422


def test_city_page_shows_what_the_script_found():
    web = json.loads((main.STATIC / "city.json").read_text()); r = json.loads((pathlib.Path(main.__file__).parent.parent / "results" / "city_pattern.json").read_text())
    assert web["clock"] == r["clock_mon_to_sun"] and web["reports"] == r["reports"] == sum(map(sum, web["clock"])) == 52322
    assert [w["times"] for w in web["winds"]] == [w["times_usual"] for w in r["winds"]] and [w["from"] for w in web["winds"]] == list(range(0, 360, 45))
    assert all(w["range95"][0] <= w["times_usual"] <= w["range95"][1] for w in r["winds"])


def test_wind_trial_moves_the_map_and_changes_nothing():
    d = cl.post("/api/demo?seed=1", json={}).json()
    for _ in range(3):
        d = cl.post(f"/api/demo/{d['id']}/ask", json={}).json()
    assert all(set(r["wind"]) == {"speed", "towards"} for r in d["reports"])
    url = f"/api/cases/{d['id']}/windtry"
    same = cl.get(url, params={"towards": d["wind"]["towards"], "speed": max(.5, d["wind"]["speed"])}).json()
    other = cl.get(url, params={"towards": (d["wind"]["towards"] + 120) % 360, "speed": 3}).json()
    assert same["best"] and other["cells"] != same["cells"]
    assert cl.get(f"/api/cases/{d['id']}").json()["cells"] == d["cells"]
    assert cl.get(url, params={"towards": 400, "speed": 3}).status_code == 422


def test_the_report_form_gets_this_hours_wind(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    w = cl.post("/api/wind", json={"lat": 14, "lon": 80}).json()
    assert w["towards"] == 90 and w["speed"] > 0
    assert cl.post("/api/wind", json={"lat": 95, "lon": 80}).status_code == 422


def test_the_report_form_previews_without_saving(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    ask = lambda **k: cl.post("/api/preview", json={"lat": 33, "lon": 45, "kind": "burning", **k})
    p = ask().json()
    assert set(p) == {"joining", "before_km", "after_km", "peak"} and not p["joining"] and p["peak"] is None and p["after_km"] < p["before_km"]
    cid, _ = open_case(monkeypatch, lat=33, lon=45); reply(cid, "ann", lat=33, lon=45)
    before = store.answers(cid)
    p = ask().json()
    assert p["joining"] and p["peak"] is None and store.answers(cid) == before   # one answer is not a lead, and nothing is saved
    assert ask(kind="none").status_code == 422


def test_a_smell_a_player_hid_stays_hidden_until_revealed():
    place = {"lat": 48.85712, "lon": 2.35213}
    d = cl.post("/api/demo/hide", json={**place, "towards": 90}).json(); cid = d["id"]
    geo = main.Geo(d)
    assert d["demo"] and len(d["reports"]) == 8 and np.hypot(*geo.xy(place["lat"], place["lon"])) <= 6.2
    assert abs((d["wind"]["towards"] - 90 + 180) % 360 - 180) <= 45      # the readings stay wrong on purpose, as in every simulated case
    saved = store.get_case(cid); r = cl.get(f"/api/demo/{cid}/reveal").json()
    assert abs(r["lat"] - place["lat"]) < .001 and abs(r["lon"] - place["lon"]) < .001
    for body in (d, cl.get(f"/api/cases/{cid}").json(), cl.post(f"/api/demo/{cid}/ask", json={}).json()):
        assert not {"hidden", "source", "x", "towards"} & set(body) and not re.search(r"48\.8571\d*, (\"lon\": )?2\.3521", json.dumps(body))
    centres = {(e["lat"], e["lon"]) for e in (cl.post("/api/demo/hide", json=place).json() for _ in range(4))}
    assert len(centres) == 4                                             # the centre moves, so it does not point at the place
    assert cl.post("/api/demo/hide", json={"lat": 89, "lon": 0}).status_code == 422
    far = cl.post("/api/demo/hide", json={"lat": 0, "lon": 179.999}).json()
    assert -180 <= far["lon"] <= 180
    assert abs(cl.get(f"/api/demo/{far['id']}/reveal").json()["lat"]) < .001


def test_the_player_turns_the_wind_as_a_whole():
    a, b = main.world(7, 0.0)[0], main.world(7, 0.0, (1.0, 2.0, 180.0))[0]
    assert np.allclose(np.hypot(a.u, a.v), np.hypot(b.u, b.v)) and np.allclose(np.hypot(a.measured.u, a.measured.v), np.hypot(b.measured.u, b.measured.v))
    assert abs(b.u[24]) < 1e-6 and b.v[24] < 0 and tuple(b.source) == (1.0, 2.0)


def test_the_fast_sums_match_the_plain_formula():
    w = Wind(np.arange(-5, 2) * 3600.0, [1, 2, 3, 2, 1, 2, 3], [2, 1, 0, -1, 1, 2, 1]); g = make_grid(0, 0); dx, dy, far = w.back_path(0)
    sig = .3 + .25 * far; plain = np.max([.3 / s * np.exp(-((4 - a - g[:, 0]) ** 2 + (-2 - b - g[:, 1]) ** 2) / (2 * s * s)) for a, b, s in zip(dx, dy, sig)], 0)
    for places, want in ((g, plain), (g[::7], plain[::7]), (g[g[:, 0] < -8], plain[g[:, 0] < -8])):   # a whole grid, scattered places, a strip
        assert np.allclose(exposure(places, 4, -2, 0, w)[0], want, atol=1e-13) and np.allclose(exposure(places, 4, -2, 0, w, exact=False)[0], want, atol=1e-6)
    assert np.allclose(p_smell(plain), .05 + .8 * (1 - np.exp(-np.array([1, 2, 4, 8, 16]) * plain[:, None])), atol=1e-13)


def test_bad_requests_get_a_clear_no_and_never_an_error(monkeypatch):
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    ok = {"lat": 40.4, "lon": -79.9}; post = lambda raw: cl.post("/api/cases", content=raw, headers={"content-type": "application/json"})
    r = cl.post("/api/cases", json={**ok, "title": "a\x00b"}); assert r.status_code == 201 and cl.get("/api/cases/" + r.json()["id"]).json()["title"] == "ab"
    assert post(b'{"lat": 40, "lon": -79, "title": "x\\ud800"}').status_code == 201
    for lat in (b"NaN", b"Infinity", b"1e999"):
        assert post(b'{"lat": ' + lat + b', "lon": 1}').status_code == 422
    assert post(b"[" * 9000 + b"]" * 9000).status_code in (400, 422)
    for path in ("/api/cases/%00", "/api/join/%00", "/case/%00/evidence"):
        assert cl.get(path).status_code == 404
    assert cl.post("/api/cases", content=iter([b"x" * 15000] * 9), headers={"content-type": "application/json"}).status_code in (400, 413)
    cid = cl.post("/api/demo?seed=3", json={}).json()["id"]
    assert cl.get(f"/api/cases/{cid}/futures?lat=nan&lon=1").status_code == 422


def test_the_join_page_does_not_wait_for_a_mail_service_that_is_down(monkeypatch):
    import httpx
    calls = []
    def down(req): calls.append(req); raise httpx.ConnectTimeout("down")
    monkeypatch.setattr(mail, "client", mail.Agentboxd("mr_test", transport=httpx.MockTransport(down)))
    assert mail.address() is None and mail.address() is None and len(calls) == 1
    mail.client.rest = 0; assert mail.address() is None and len(calls) == 2


def test_people_may_answer_an_email_in_their_own_language():
    for text, want in {"Sí.": "yes", "Oui": "yes", "Não": "no", "Nein!": "no", "Hayır": "no", "Нет.": "no", "はい。": "yes", "아니요": "no", "نعم": "yes", "不是。": "no", "Tidak": "no"}.items():
        assert mail.read_reply(text) == want


def test_many_people_and_double_taps_at_the_same_moment(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    monkeypatch.setattr(services, "wind", lambda *a: EAST(time.time()))
    cid = cl.post("/api/cases", json={"lat": 11, "lon": 77}).json()["id"]
    say = lambda i: cl.post(f"/api/cases/{cid}/reports", json={"lat": 11, "lon": 77 + i / 500, "smell": True, "device": f"device-{i:04}"}).status_code
    with ThreadPoolExecutor(12) as x:
        assert set(x.map(say, range(12))) == {201}
        assert sorted(x.map(lambda _: say(50), range(4))) == [201, 429, 429, 429]
    d = cl.get(f"/api/cases/{cid}").json(); assert len(d["reports"]) == 13 and d["chain_ok"]
