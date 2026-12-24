"""Is "Will it reach my street?" trustworthy? Compares forecasts with what simulated people then smelled.
The simulated wind forecast is better than a real one, so expect worse in real life.
Run: python -m scripts.street_forecast 120"""
import json, sys
from multiprocessing import Pool
import numpy as np
from app.engine import Case, make_grid
from app.simulate import World

def run(seed):
    rng = np.random.default_rng(850_000 + seed); w = World(rng, hours=12); T = 14400.0; g = make_grid(0, 0); people = rng.uniform(-9, 9, (150, 2))
    first = next((p for p in people if w.smell(*p, T)), people[0]); t = T
    reps = [w.report(*p, T) for p in people[np.argsort(np.hypot(*(people - first).T))[:8]]]
    for k in range(6):
        t = T + k * 900; reps += [w.report(*people[i], t) for i, *_ in Case(reps, w.measured, g).next_checks(people, t)]
    c = Case(reps, w.measured, g)
    if c.status()[0] == "not_enough_evidence": return None      # the app gives no forecast here
    return [(c.forecast(people, t + h * 3600), np.array([w.smell(*q, t + h * 3600) for q in people], float)) for h in (.5, 1, 2, 3)]

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 120
    with Pool() as pool: R = [r for r in pool.map(run, range(n)) if r]
    p, y = (np.concatenate([h[k] for r in R for h in r]) for k in (0, 1)); bands = [(0, .1), (.1, .2), (.2, .4), (.4, .6), (.6, 1.01)]
    out = {"cases_with_a_lead": len(R), "forecasts": len(p), "error": round(float(np.mean((p - y) ** 2)), 3), "error_of_always_saying_the_average": round(float(y.mean() * (1 - y.mean())), 3),
           "said_vs_happened": {f"{int(a * 100)}-{int(min(b, 1) * 100)}%": round(float(y[(p >= a) & (p < b)].mean()), 2) for a, b in bands}}
    print(json.dumps(out, indent=1)); json.dump(out, open("results/street_forecast.json", "w"), indent=1)
