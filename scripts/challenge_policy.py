"""Once there is a lead, is it better to challenge it or to keep asking what teaches the most?
Run: python -m scripts.challenge_policy 150"""
import json, sys
from multiprocessing import Pool
import numpy as np
from app.engine import Case, make_grid
from app.questions import challenge
from app.simulate import World

def run(a):
    seed, policy = a; rng = np.random.default_rng(940_000 + seed); w = World(rng, hours=12); T = 4 * 3600.0
    people, grid = rng.uniform(-9, 9, (150, 2)), make_grid(0, 0)
    first = next((p for p in people if w.report(*p, T).smell), people[0])
    reps = [w.report(*p, T) for p in people[np.argsort(np.hypot(*(people - first).T))[:8]]]
    c = Case(reps, w.measured, grid)
    for k in range(1, 9):
        t = T + k * 900
        ask = [q["i"] for q in challenge(c, people, t, 3)] if policy == "challenge" and c.status()[0] != "not_enough_evidence" else []
        ask = ask or [i for i, *_ in c.next_checks(people, t)]
        reps = reps + [w.report(*people[i], t) for i in ask]; c = Case(reps, w.measured, grid)
        if c.status()[0] == "located":
            return float(np.hypot(*(c.best() - w.source)))
    return None

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 150; out = {"cases": n}
    with Pool() as p:
        for policy in ("ordinary", "challenge"):
            e = [r for r in p.map(run, [(s, policy) for s in range(n)]) if r is not None]
            out[policy] = {"named_an_area": len(e), "within_2km": int(sum(x <= 2 for x in e)), "share_within_2km": round(float(np.mean([x <= 2 for x in e])), 3) if e else None}
    print(json.dumps(out, indent=1)); json.dump(out, open("results/challenge_policy.json", "w"), indent=1)
