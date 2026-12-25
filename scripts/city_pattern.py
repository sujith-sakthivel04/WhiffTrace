"""When and with which wind do people in Pittsburgh report a bad smell? Counts only, no model.

Data: the same download as scripts/backtest_pittsburgh.py (CMU CREATE Lab "Smell Pittsburgh" v2.2, BSD-3-Clause).
Run:  python -m scripts.city_pattern data/pgh

Writes results/city_pattern.json, and web/public/city.json for the page. Reports show when people were awake
and smelled something, so a quiet hour at night is not proof of clean air. For wind, each direction is compared
with how often the wind blew from there, or the most common wind would always look the worst.
"""
import json, sys
import numpy as np, pandas as pd
from scripts.backtest_pittsburgh import FEEDS, KX, KY, LAT0, LON0, load

YEARS, CELL, SECTORS = (2021, 2026), 1.0, 8


def wind_hours(root):
    """Which of the eight directions the wind came FROM in every hour with a reading, and how strong it was."""
    w = []
    for f in FEEDS:
        q = pd.read_csv(f"{root}/dataset/v2.2/esdr_raw/{f}.csv")
        dr, sp = [next(c for c in q if k in c) for k in ("SONICWD", "SONICWS")]
        q = q[["EpochTime", dr, sp]].dropna(); q = q[q[dr].between(0, 360) & q[sp].between(0, 60)]
        v, a = q[sp] * .44704, np.radians(q[dr])
        w.append(pd.DataFrame({"h": q.EpochTime // 3600, "u": -v * np.sin(a), "v": -v * np.cos(a)}))
    w = pd.concat(w).groupby("h").mean()
    from_ = np.degrees(np.arctan2(-w.u, -w.v)) % 360
    return pd.DataFrame({"dir": ((from_ + 22.5) // 45 % SECTORS).astype(int), "speed": np.hypot(w.u, w.v)}, index=w.index)


def main(root):
    s, _ = load(root); s = s[s.year.between(*YEARS)]
    w = wind_hours(root); at = pd.to_datetime(w.index * 3600, unit="s", utc=True)
    w = w[(at.year >= YEARS[0]) & (at.year <= YEARS[1]) & (w.index >= s.h.min()) & (w.index <= s.h.max())]
    local = pd.to_datetime(s.EpochTime, unit="s", utc=True).dt.tz_convert("America/New_York")
    clock = np.zeros((7, 24), int); np.add.at(clock, (local.dt.day_of_week, local.dt.hour), 1)
    s = s.join(w[["dir"]], on="h").dropna(subset=["dir"]); s["dir"] = s.dir.astype(int)
    mean = len(s) / len(w); winds = []
    # Whole days are drawn again and again, because one bad day brings hundreds of reports that belong together.
    rng = np.random.default_rng(0); day = lambda h: (h - 5) // 24
    R = pd.crosstab(day(s.h), s.dir).reindex(columns=range(SECTORS), fill_value=0); H = pd.crosstab(day(w.index), w.dir.to_numpy()).reindex(columns=range(SECTORS), fill_value=0)
    R = R.reindex(H.index, fill_value=0).to_numpy(); H = H.to_numpy(); draws = []
    for _ in range(1000):
        i = rng.integers(0, len(H), len(H)); r, h = R[i].sum(0), H[i].sum(0); draws.append(r / h / (r.sum() / h.sum()))
    lo, hi = np.percentile(draws, [2.5, 97.5], axis=0)
    gx, gy = np.floor(s.x / CELL), np.floor(s.y / CELL)
    for d in range(SECTORS):
        q = s.dir == d; hours = int((w.dir == d).sum())
        c = pd.Series(1, index=pd.MultiIndex.from_arrays([gx[q], gy[q]])).groupby(level=[0, 1]).sum(); top = c.max()
        winds.append({"from_deg": d * 45, "hours": hours, "reports": int(q.sum()), "mean_speed": round(float(w.speed[w.dir == d].mean()), 1), "times_usual": round(int(q.sum()) / hours / mean, 2), "range95": [round(float(lo[d]), 2), round(float(hi[d]), 2)],
                      "cells": [[round(LAT0 + (y + .5) * CELL / KY, 4), round(LON0 + (x + .5) * CELL / KX, 4), round(float(n / top), 3)] for (x, y), n in c.items() if n >= 5]})
    out = {"years": list(YEARS), "reports": int(clock.sum()), "first": str(local.min().date()), "last": str(local.max().date()), "hours_with_wind": len(w), "clock_mon_to_sun": clock.tolist(), "biggest_day": int(local.dt.date.value_counts().max()),
           "winds": [{k: v for k, v in x.items() if k != "cells"} for x in winds]}
    json.dump(out, open("results/city_pattern.json", "w"), indent=1); print(json.dumps({**out, "clock_mon_to_sun": None}))
    json.dump({"reports": out["reports"], "clock": clock.tolist(), "winds": [{"from": x["from_deg"], "times": x["times_usual"], "speed": x["mean_speed"], "n": x["reports"], "cells": x["cells"]} for x in winds]}, open("web/public/city.json", "w"), separators=(",", ":"))
    h = clock.sum(0); print("by hour", h.tolist(), "by day", clock.sum(1).tolist(), [len(x["cells"]) for x in winds])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "data/pgh")
