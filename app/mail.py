"""Agentboxd: ask by email, read YES / NO from the reply. Off unless AGENTBOXD_API_KEY is set.

People join by emailing us first (JOIN <code>), so we only ever write to an address whose owner
contacted us. Sends carry an Idempotency-Key and replies are claimed, saved, then acknowledged,
so a crash or a repeat delivery cannot send twice or count an answer twice.
"""
import logging, os, re, threading, time
from email.utils import parseaddr
import httpx
import sqlalchemy as sa
from . import store, witness

log = logging.getLogger("whifftrace.mail")
# The question is in English, but people often answer in their own language. A word stands here only if it is clear in all of them.
WORDS = {"yes": "yes y sí si oui sim ja evet да ya iya نعم 是 はい 네 예 ஆம் ஆமாம் हाँ हां हा", "no": "no n non não nao nein hayır нет tidak لا 否 不是 いいえ 아니요 아니오 இல்லை नहीं नही", "unsure": "unsure maybe தெரியவில்லை पता", "away": "pass away", "stop": "stop unsubscribe நிறுத்து रोकें"}
LOOKUP = {w: k for k, ws in WORDS.items() for w in ws.split()} | {"not sure": "unsure", "पता नहीं": "unsure"}


def read_reply(text):
    """Only a first line that is exactly one known answer counts. Anything else is left for a person."""
    line = next((l.strip() for l in (text or "").splitlines() if l.strip()), "")
    if line.startswith(">"):
        return None
    m = re.fullmatch(r"join\s+([0-9a-f]{8})[.!]?", line, re.I)
    return ("join", m[1].upper()) if m else LOOKUP.get(re.sub(r"[\s.,!।。！，、،]+$", "", line).lower())


class Agentboxd:
    def __init__(self, key, base="https://api.agentboxd.com", transport=None):
        self.http = httpx.Client(base_url=base, headers={"Authorization": f"Bearer {key}"}, timeout=40, transport=transport)
        self.box, self.rest = None, 0

    def call(self, path, body, key=None, patience=40):
        r = self.http.post(path, json=body, headers={"Idempotency-Key": key} if key else {}, timeout=patience)
        r.raise_for_status()
        return r.json() if r.content else {}

    def inbox(self, patience=40):
        if not self.box:
            self.box = self.call("/v1/inboxes", {"display_name": "WhiffTrace", "client_id": os.getenv("AGENTBOXD_CLIENT_ID", "whifftrace")}, patience=patience)
        return self.box

    def send(self, to, subject, text, key):
        return self.call(f"/v1/inboxes/{self.inbox()['id']}/messages/send", {"to": to, "subject": subject, "text": text}, key)

    def claim(self, wait=0):
        return self.call(f"/v1/inboxes/{self.inbox()['id']}/messages/claim", {"limit": 10, "lease_seconds": 120, "wait": wait}).get("data", [])

    def ack(self, lease): self.call(f"/v1/messages/{lease['message']['id']}/ack", {"lease_id": lease["lease_id"], "mark_read": True})
    def nack(self, lease): self.call(f"/v1/messages/{lease['message']['id']}/nack", {"lease_id": lease["lease_id"], "delay_seconds": 30})


client = None        # set by start(), or by a test


def address():
    """Where to write to join, or None. While Agentboxd is down this gives up quickly, and asks it at most twice a minute,
    so the page that people join on never waits for it."""
    if not client or not client.box and time.time() < client.rest:
        return None
    try:
        return client.inbox(8)["address"]
    except (httpx.HTTPError, KeyError, ValueError) as e:
        client.box, client.rest = None, time.time() + 30
        log.warning("Agentboxd is unreachable: %s", type(e).__name__)
        return None


def question(k, target):
    import json
    card = json.loads(k["snapshot"])["card"]; what = "a smell like " + target if target != "other" else "the unusual smell"
    if card is not None:
        return ("WhiffTrace practice question", f"This is a practice case. Nothing real has happened.\n\nYour card says: {'you CAN smell it' if card else 'you can NOT smell it'}.\n\n"
                "Reply with one word: YES or NO.\nReply STOP to leave.")
    return ("WhiffTrace: one quick question", f"Where you are right now, do you notice {what}?\n\nReply with one word: YES, NO, UNSURE, or PASS if you have moved away.\n"
            "This question closes in 10 minutes. Please do not go looking for the smell. If you feel unwell or in danger, leave the area and call your local emergency number.\n\nReply STOP to leave.")


def flush(target_of):
    """Send queued questions. Safe to repeat: the check id is the idempotency key."""
    for k in witness.many(sa.select(store.checks).where(store.checks.c.mail == "queued", store.checks.c.state == "pending")):
        v = witness.one(sa.select(store.volunteers).where(store.volunteers.c.id == k["volunteer_id"])); state = "skipped"
        if v and v["email"] and not v["stopped"] and k["expires"] > time.time():
            try:
                client.send(v["email"], *question(k, target_of(k["case_id"])), key="check-" + k["id"]); state = "sent"
            except httpx.HTTPStatusError as e:
                state = "failed" if e.response.status_code in (400, 403, 404, 422) else "queued"
            except httpx.HTTPError:
                state = "queued"
        with store.db.begin() as c:
            c.execute(store.checks.update().where(store.checks.c.id == k["id"]).values(mail=state))


def receive(msg, geo_of, target_of):
    """Turn one email into at most one action. Returns what happened, for the log and tests."""
    sender = parseaddr(msg.get("from") or "")[1].lower()
    if not sender or msg.get("auto_reply") or msg.get("withheld") or {"spf-fail", "dmarc-fail"} & set(msg.get("labels") or []):
        return "ignored"
    got = read_reply(msg.get("extracted_text") or msg.get("text")); V = store.volunteers
    if got is None:
        return "unclear"
    if isinstance(got, tuple):
        with store.db.begin() as c:      # a code works once, for the first address that uses it
            n = c.execute(V.update().where(V.c.code == got[1], V.c.email.is_(None), V.c.stopped == sa.false(), V.c.until > time.time()).values(email=sender)).rowcount
        return "joined" if n else "bad code"
    people = witness.many(sa.select(V).where(V.c.email == sender))
    if got == "stop":
        for v in people: witness.leave(v["id"])
        return "stopped"
    waiting = [(v, k) for v in people if (k := witness.pending(v["id"]))]
    if len(waiting) != 1:                # nothing open, or we cannot tell which question this answers
        return "no open question"
    v, k = waiting[0]
    return witness.answer(v, k["id"], got, target_of(k["case_id"]), "email", geo_of(k["case_id"]))[0]


def step(geo_of, target_of, wait=0):
    flush(target_of); done = []
    for lease in client.claim(wait):
        try:
            done.append(receive(lease["message"], geo_of, target_of))
        except Exception:                # keep the message: it comes back after 30 seconds
            log.exception("Could not process a message"); client.nack(lease); continue
        client.ack(lease)
    return done


def start(geo_of, target_of):
    global client
    key = os.getenv("AGENTBOXD_API_KEY")
    if not key:
        return
    client = Agentboxd(key, os.getenv("AGENTBOXD_BASE_URL", "https://api.agentboxd.com"))

    def loop():
        while True:
            try:
                step(geo_of, target_of, wait=5)
            except Exception as e:
                log.warning("Mail loop will retry: %s", type(e).__name__); time.sleep(15)
    threading.Thread(target=loop, daemon=True, name="agentboxd").start()
