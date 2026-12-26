"""Database. SQLite by default; set DATABASE_URL to use Postgres."""
import hashlib, json, os, secrets, time
import sqlalchemy as sa

URL = os.getenv("DATABASE_URL", "sqlite:///whifftrace.db").replace("postgres://", "postgresql+psycopg://").replace("postgresql://", "postgresql+psycopg://")
db = sa.create_engine(URL, pool_pre_ping=True, connect_args={"check_same_thread": False} if URL.startswith("sqlite") else {})
meta = sa.MetaData()
cases = sa.Table("cases", meta, sa.Column("id", sa.String, primary_key=True), sa.Column("title", sa.String), sa.Column("lat", sa.Float),
                 sa.Column("lon", sa.Float), sa.Column("created", sa.Float), sa.Column("demo_seed", sa.Integer), sa.Column("clock", sa.Float))
reports = sa.Table("reports", meta, sa.Column("id", sa.Integer, primary_key=True), sa.Column("case_id", sa.String, index=True),
                   sa.Column("t", sa.Float), sa.Column("lat", sa.Float), sa.Column("lon", sa.Float), sa.Column("smell", sa.Boolean),
                   sa.Column("kind", sa.String), sa.Column("note", sa.String), sa.Column("device", sa.String), sa.Column("prev", sa.String), sa.Column("hash", sa.String),
                   sa.UniqueConstraint("case_id", "prev"))   # two reports can never claim the same place in the chain
predictions = sa.Table("predictions", meta, sa.Column("id", sa.Integer, primary_key=True), sa.Column("case_id", sa.String, index=True),
                       sa.Column("made", sa.Float), sa.Column("target", sa.Float), sa.Column("points", sa.Text), sa.Column("after_report", sa.Integer), sa.Column("hash", sa.String))
# Kept in new tables so a database made by an earlier version keeps working.
case_meta = sa.Table("case_meta", meta, sa.Column("case_id", sa.String, primary_key=True), sa.Column("owner", sa.String), sa.Column("target", sa.String))
volunteers = sa.Table("volunteers", meta, sa.Column("id", sa.Integer, primary_key=True), sa.Column("case_id", sa.String, index=True),
                      sa.Column("token", sa.String, unique=True), sa.Column("code", sa.String, unique=True), sa.Column("lat", sa.Float), sa.Column("lon", sa.Float),
                      sa.Column("until", sa.Float), sa.Column("lang", sa.String), sa.Column("email", sa.String), sa.Column("stopped", sa.Boolean, default=False), sa.Column("seen", sa.Float))
checks = sa.Table("checks", meta, sa.Column("id", sa.String, primary_key=True), sa.Column("case_id", sa.String, index=True), sa.Column("volunteer_id", sa.Integer, index=True),
                  sa.Column("made", sa.Float), sa.Column("expires", sa.Float), sa.Column("snapshot", sa.Text), sa.Column("seal", sa.String),
                  sa.Column("state", sa.String), sa.Column("spare", sa.Integer), sa.Column("mail", sa.String), sa.Column("channel", sa.String),
                  sa.Column("smell", sa.Boolean), sa.Column("answered", sa.Float), sa.Column("impact", sa.Text))
# Answers people took back. The row keeps its place in the chain, but its place, note and device are erased.
withdrawn = sa.Table("withdrawn", meta, sa.Column("report_id", sa.Integer, primary_key=True, autoincrement=False), sa.Column("case_id", sa.String, index=True), sa.Column("t", sa.Float))
outcomes = sa.Table("outcomes", meta, sa.Column("case_id", sa.String, primary_key=True), sa.Column("what", sa.String), sa.Column("t", sa.Float))
# What someone with the inspector link reported back. Every step is kept, and the newest one counts.
visits = sa.Table("visits", meta, sa.Column("id", sa.Integer, primary_key=True), sa.Column("case_id", sa.String, index=True), sa.Column("what", sa.String), sa.Column("t", sa.Float))
# Where a player hid the smell in a simulated case (km from its centre), and the way they made the wind blow. Kept apart
# from the case so that nothing which reads a case can give the answer away.
hidden = sa.Table("hidden", meta, sa.Column("case_id", sa.String, primary_key=True), sa.Column("x", sa.Float), sa.Column("y", sa.Float), sa.Column("towards", sa.Float))
settings = sa.Table("settings", meta, sa.Column("name", sa.String, primary_key=True), sa.Column("value", sa.String))
meta.create_all(db)


def keep(name, make):
    """A setting made once and then remembered, so a restart does not change it."""
    for _ in range(3):
        with db.connect() as c:
            v = c.execute(sa.select(settings.c.value).where(settings.c.name == name)).scalar()
        if v:
            return v
        try:
            with db.begin() as c:
                c.execute(settings.insert().values(name=name, value=make()))
        except sa.exc.IntegrityError:
            pass              # another process was first; read its value
    raise RuntimeError("Could not save a setting")


def digest(d):
    return hashlib.sha256(json.dumps(d, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def rows(table, case_id):
    with db.connect() as c:
        return [dict(r) for r in c.execute(sa.select(table).where(table.c.case_id == case_id).order_by(table.c.id)).mappings()]


def gone(case_id):
    with db.connect() as c:
        return set(c.execute(sa.select(withdrawn.c.report_id).where(withdrawn.c.case_id == case_id)).scalars())


def answers(case_id):
    """Every answer that has not been taken back."""
    out = gone(case_id)
    return [r for r in rows(reports, case_id) if r["id"] not in out]


def withdraw(case_id, device):
    """Take back every answer from one device: it stops counting, and what it said and where is erased. Returns how many."""
    with db.begin() as c:
        ids = list(c.execute(sa.select(reports.c.id).where(reports.c.case_id == case_id, reports.c.device == device)).scalars())
        if ids:
            c.execute(withdrawn.insert(), [{"report_id": i, "case_id": case_id, "t": time.time()} for i in ids])
            c.execute(reports.update().where(reports.c.id.in_(ids)).values(lat=None, lon=None, smell=False, kind="none", note="", device="withdrawn"))
    return len(ids)


def delete_case(case_id):
    with db.begin() as c:
        for t in (reports, predictions, volunteers, checks, withdrawn, outcomes, visits, hidden, case_meta):
            c.execute(t.delete().where(t.c.case_id == case_id))
        c.execute(cases.delete().where(cases.c.id == case_id))


def rough(v):
    """A coordinate rounded to about 500 m, the closest that a real place is ever shown."""
    return round(round(v / .005) * .005, 3)


def get_case(cid):
    with db.connect() as c:
        r = c.execute(sa.select(cases).where(cases.c.id == cid)).mappings().first()
    if not r:
        return None
    # A real case is centred on the first person's place, so its centre is rounded too. Older cases were saved with more detail.
    return dict(r) if r["demo_seed"] is not None else {**r, "lat": rough(r["lat"]), "lon": rough(r["lon"])}


FIELDS = ("case_id", "t", "lat", "lon", "smell", "kind", "note", "prev")


def add_report(d, first=None):
    """Each report stores the hash of the one before it, so later edits are detectable.
    `first(conn)` runs in the same transaction; if it returns False nothing is saved."""
    for attempt in range(8):
        try:
            with db.begin() as c:
                # Answers to one case are written one after another. SQLite has no such lock, so there a clash is tried again.
                c.execute(sa.select(cases.c.id).where(cases.c.id == d["case_id"]).with_for_update())
                if first and not first(c):
                    return None
                last = c.execute(sa.select(reports.c.hash).where(reports.c.case_id == d["case_id"]).order_by(reports.c.id.desc()).limit(1)).scalar()
                row = {**d, "prev": last or "start:" + d["case_id"]}
                row["hash"] = digest({k: row[k] for k in FIELDS})
                c.execute(reports.insert().values(**row))
                return row
        except (sa.exc.IntegrityError, sa.exc.OperationalError):
            if attempt == 7:
                raise
            time.sleep(secrets.randbelow(40) / 1000 * (attempt + 1))


def chain_ok(rs, out=()):
    """True if no record was changed. A withdrawn answer has no content left to check, but its place in the chain still counts."""
    prev = None
    for r in rs:
        if r["prev"] != (prev or "start:" + r["case_id"]) or r["id"] not in out and r["hash"] != digest({k: r[k] for k in FIELDS}):
            return False
        prev = r["hash"]
    return True
