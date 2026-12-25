"""Do the app's six questions beat six random ones? Same people, same answers, same wind, same final step.
Each case is played against ten different random choices, so one lucky draw does not decide it.
Run: python -m scripts.beat_the_app 150"""
import json, os, sys
os.environ["DATABASE_URL"] = "sqlite://"      # the puzzle needs no saved data
from multiprocessing import Pool
import numpy as np
from app.engine import Case
from app.main import QUESTIONS, puzzle

DRAWS = 10

def run(seed):
    w, people, ans, start, chosen, grid, _ = puzzle(seed)
    left = [i for i in range(len(people)) if i not in start]
    rng = np.random.default_rng(700_000 + seed); draws = [rng.choice(left, QUESTIONS, replace=False) for _ in range(DRAWS)]
    miss = lambda extra: round(float(np.hypot(*(Case([ans[i] for i in [*start, *extra]], w.measured, grid).best() - w.source))), 1)   # 0.1 km, as shown on screen
    return miss(chosen), [miss(d) for d in draws]

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 150
    with Pool() as p:
        r = p.map(run, range(n))
    a = np.array([x for x, _ in r])[:, None]; b = np.array([y for _, y in r]); share = lambda x: round(float(x.mean()), 3)
    out = {"cases": n, "random_choices_per_case": DRAWS, "app_closer": share(a < b), "tie": share(a == b), "random_closer": share(a > b),
           "app_median_error_km": round(float(np.median(a)), 2), "random_median_error_km": round(float(np.median(b)), 2)}
    print(json.dumps(out, indent=1)); json.dump(out, open("results/beat_the_app.json", "w"), indent=1)
