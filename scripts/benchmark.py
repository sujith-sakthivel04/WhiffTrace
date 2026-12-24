"""Does asking the RIGHT person beat asking anyone? Run: python -m scripts.benchmark 300"""
import json, sys
from multiprocessing import Pool
import numpy as np
from app.engine import Case, make_grid
from app.simulate import World

def run(seed, policy, start=8, extra=16):
    rng = np.random.default_rng(seed); w = World(rng); grid = make_grid(0, 0)
    people = rng.uniform(-9, 9, (150, 2)); T = 4 * 3600.0
    # Every case starts the same way: someone smells it, then neighbours answer.
    first = next((p for p in people if w.smell(*p, T)), people[0])
    idx = np.argsort(np.hypot(*(people - first).T))[:start]
    reps = [w.report(*people[i], T) for i in idx]
    pol = np.random.default_rng(seed + 10**6); err = {}; res = {}
    for k in range(extra + 1):
        c = Case(reps, w.measured, grid)
        if k in (0, 8, 16):
            err[start + k] = float(np.hypot(*(c.best() - w.source))); st, area = c.status(); res[start + k] = (st, area, bool(np.hypot(*(grid[c.region()] - w.source).T).min() <= 0.5))
        t = T + (k // 4 + 1) * 900
        i = c.next_checks(people, t, 1)[0][0] if policy == "smart" else pol.integers(len(people))
        reps.append(w.report(*people[i], t))
    return err, res

def noise(seed):
    """No source at all: people say 'smell' at random. The engine should refuse to name a place."""
    rng = np.random.default_rng(seed); w = World(rng); T = 4 * 3600.0; rate = rng.uniform(.1, .6)
    from app.engine import Report
    reps = [Report(*rng.uniform(-9, 9, 2), T + 900 * (i // 6), bool(rng.random() < rate)) for i in range(24)]
    return Case(reps, w.measured, make_grid(0, 0)).status()[0]

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 200; out = {"cases": n}; pool = Pool()
    for pol in ("random", "smart"):
        r = pool.starmap(run, [(s, pol) for s in range(n)])
        out[pol] = {k: {"median_error_km": round(float(np.median([e[k] for e, _ in r])), 2),
                        "within_2km": round(float(np.mean([e[k] <= 2 for e, _ in r])), 3),
                        "says_located": round(float(np.mean([s[k][0] == "located" for _, s in r])), 3),
                        "within_2km_when_located": round(float(np.mean([e[k] <= 2 for e, s in r if s[k][0] == "located"] or [0])), 3)}
                    for k in (8, 16, 24)}
        for k in (8, 16, 24):
            out[pol][k]["truth_inside_80pct_area"] = round(float(np.mean([s[k][2] for _, s in r])), 3)
    ns = pool.map(noise, range(n))
    out["no_source"] = {k: round(ns.count(k) / n, 3) for k in ("not_enough_evidence", "narrowing", "located")}
    print(json.dumps(out, indent=1)); json.dump(out, open("results/benchmark.json", "w"), indent=1)
