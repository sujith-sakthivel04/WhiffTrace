"""The honest question: the FIRST time the app names a possible area, is it right?
Run: python -m scripts.first_call 200     (seeds here were never used to tune the rules)"""
import json, sys
from multiprocessing import Pool
import numpy as np
from app.engine import Case, Report, make_grid
from app.simulate import World

def run(a):
    seed, real = a; rng = np.random.default_rng(920_000 + seed); w = World(rng, hours=12); T = 4 * 3600.0
    people, rate, grid = rng.uniform(-9, 9, (150, 2)), rng.uniform(.05, .6), make_grid(0, 0)
    ask = (lambda p, t: w.report(*p, t)) if real else (lambda p, t: Report(*p, t, bool(rng.random() < rate)))
    first = next((p for p in people if ask(p, T).smell), people[0])
    reps = [ask(p, T) for p in people[np.argsort(np.hypot(*(people - first).T))[:8]]]
    for k in range(1, 9):
        t = T + k * 900
        reps += [ask(people[i], t) for i, *_ in Case(reps, w.measured, grid).next_checks(people, t)]
        c = Case(reps, w.measured, grid)
        if c.status()[0] == "located":
            return float(np.hypot(*(c.best() - w.source))), len(reps)
    return None

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 200
    with Pool() as p:
        hit = [r for r in p.map(run, [(s, 1) for s in range(n)]) if r]; false = [r for r in p.map(run, [(s, 0) for s in range(n)]) if r]
    e = np.array([r[0] for r in hit])
    out = {"cases": n, "declared_within_32_answers": len(hit), "within_2km": int((e <= 2).sum()), "within_3km": int((e <= 3).sum()),
           "median_error_km": round(float(np.median(e)), 2), "worst_error_km": round(float(e.max()), 1), "false_alarms_with_no_source": len(false)}
    print(json.dumps(out, indent=1)); json.dump(out, open("results/first_call.json", "w"), indent=1)
