"""Blind test on REAL reports. Finds the point whose wind-shadow best explains WHO reports WHEN.

Data: CMU CREATE Lab "Smell Pittsburgh" v2.2 (BSD-3-Clause):
  git clone --depth 1 https://github.com/CMU-CREATE-Lab/smell-pittsburgh-prediction data/pgh
Run:  python -m scripts.backtest_pittsburgh data/pgh

The model never sees plant locations; they are only used at the end to measure the error.
It compares each neighbourhood with ITSELF under other winds, so busy areas get no advantage.
"""
import json, sys
import numpy as np, pandas as pd

LAT0, LON0 = 40.40, -79.92
KX, KY = 111.32 * np.cos(np.radians(LAT0)), 110.57
PLANTS = {"Clairton Coke Works": (40.297, -79.871), "Edgar Thomson steel mill": (40.3951, -79.8596)}
FEEDS = ["Feed_28_Liberty_ACHD", "Feed_26_Lawrenceville_ACHD", "Feed_3_North_Braddock_ACHD",
         "Feed_1_Avalon_ACHD", "Feed_43_and_Feed_11067_Parkway_East_ACHD_DATA1"]
CELL = 1.5
xy = lambda lat, lon: ((np.asarray(lon) - LON0) * KX, (np.asarray(lat) - LAT0) * KY)


def load(root):
    d = f"{root}/dataset/v2.2/"
    s = pd.read_csv(d + "smell_raw.csv")
    s = s[s.smell_value >= 3].copy()
    s["h"] = s.EpochTime // 3600
    w = []
    for f in FEEDS:
        q = pd.read_csv(f"{d}esdr_raw/{f}.csv")
        dr, sp = [next(c for c in q if k in c) for k in ("SONICWD", "SONICWS")]
        q = q[["EpochTime", dr, sp]].dropna()
        q = q[q[dr].between(0, 360) & q[sp].between(0, 60)]
        v, a = q[sp] * 0.44704, np.radians(q[dr])
        w.append(pd.DataFrame({"h": q.EpochTime // 3600, "u": -v * np.sin(a), "v": -v * np.cos(a)}))
    s = s.join(pd.concat(w).groupby("h").mean(), on="h").dropna(subset=["u", "v"])
    s["x"], s["y"] = xy(s.skewed_latitude, s.skewed_longitude)
    s = s[(s.x.abs() < 27) & (s.y.abs() < 24)]
    s["bin"] = (np.degrees(np.arctan2(s.u, s.v)) % 360 // 10).astype(int)
    s["day"] = (s.EpochTime - 5 * 3600) // 86400
    s["year"] = pd.to_datetime(s.EpochTime, unit="s").dt.year
    s["cx"], s["cy"] = np.floor(s.x / CELL), np.floor(s.y / CELL)
    n = s.groupby(["cx", "cy"]).size().reset_index(name="n")
    n = n[n.n >= 20].reset_index(drop=True); n["c"] = n.index
    return s.merge(n[["cx", "cy", "c"]], on=["cx", "cy"]), np.c_[(n.cx + .5) * CELL, (n.cy + .5) * CELL]


def grid():
    x, y = np.meshgrid(np.arange(-25, 26.0), np.arange(-22, 26.0))
    return np.c_[x.ravel(), y.ravel()]


def shadow(G, P, sig, L):
    d = P[None] - G[:, None]
    dist, br = np.hypot(d[..., 0], d[..., 1]), np.degrees(np.arctan2(d[..., 0], d[..., 1]))
    off = lambda b: (br - (b * 10 + 5) + 180) % 360 - 180
    return np.array([np.exp(-.5 * (off(b) / sig) ** 2 - dist / L) for b in range(36)])


def counts(s, nc, rng=None, mode=None):
    d = s.groupby(["day", "bin", "c"]).size().clip(upper=3).reset_index(name="n")  # max 3 per area per day
    u, inv = np.unique(d.day, return_inverse=True); n = d.n.to_numpy(float); b = d.bin.to_numpy()
    if mode == "scramble": b = (b + rng.integers(0, 36, len(u))[inv]) % 36
    if mode == "bootstrap": n = n * np.bincount(rng.integers(0, len(u), len(u)), minlength=len(u))[inv]
    N = np.zeros((36, nc)); np.add.at(N, (b, d.c), n)
    return N


def score(N, k, boost=5.0, extra=0.0):
    base = N.sum(0) + .5; base /= base.sum()
    p = base * (1 + boost * k + extra); p /= p.sum(-1, keepdims=True)
    return np.einsum("bc,bsc->s", N, np.log(p) - np.log(base))


def two(N, k, G, boost=5.0):
    far = lambda a: np.hypot(*(G - G[a]).T) < 4
    a = score(N, k).argmax()
    for _ in range(6):
        l = score(N, k, extra=boost * k[:, [a]]); l[far(a)] = -1e18; b = l.argmax()
        l = score(N, k, extra=boost * k[:, [b]]); l[far(b)] = -1e18
        if l.argmax() == a: break
        a = l.argmax()
    return a, b


def main(root):
    s, P = load(root); G = grid(); rng = np.random.default_rng(0)
    T = {k: np.array(xy(*v)) for k, v in PLANTS.items()}; cl, et = T.values()
    err = lambda i, t: round(float(np.hypot(*(G[i] - t))), 1)
    out = {"reports_used": len(s), "periods": {}}
    for name, m in {"2016-2020": s.year <= 2020, "2021-2026": s.year >= 2021}.items():
        q = s[m]; N = counts(q, len(P)); k = shadow(G, P, 25, 20); L = score(N, k)
        boot = [err(score(counts(q, len(P), rng, "bootstrap"), k).argmax(), cl) for _ in range(30)]
        null = [float(score(counts(q, len(P), rng, "scramble"), k).max()) for _ in range(30)]
        sens = []
        for sig in (20, 30):
            for l in (15, 30):
                kk = shadow(G, P, sig, l); a, b = two(N, kk, G)
                sens.append({"spread_deg": sig, "decay_km": l, "one_source_error_km": err(score(N, kk).argmax(), cl),
                             "two_source_errors_km": {"Clairton": min(err(a, cl), err(b, cl)), "Edgar Thomson": min(err(a, et), err(b, et))}})
        out["periods"][name] = {"reports": len(q), "error_to_clairton_km": err(L.argmax(), cl),
            "bootstrap_error_km_min_median_max": [min(boot), float(np.median(boot)), max(boot)],
            "score": round(float(L.max())), "best_score_with_scrambled_wind": round(max(null)), "sensitivity": sens}
        if name == "2021-2026":
            h = np.exp((L - L.max()) / 150)   # softened for display only, not a probability
            json.dump({"note": "Relative match score, softened for display. Not a probability.",
                       "cells": [[round(LAT0 + g[1] / KY, 4), round(LON0 + g[0] / KX, 4), round(float(v), 3)] for g, v in zip(G, h) if v > .02],
                       "best": [LAT0 + G[L.argmax()][1] / KY, LON0 + G[L.argmax()][0] / KX], "plants": PLANTS,
                       "error_km": err(L.argmax(), cl), "reports": len(q)}, open("web/public/pittsburgh.json", "w"))
    print(json.dumps(out, indent=1)); json.dump(out, open("results/pittsburgh.json", "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "data/pgh")
