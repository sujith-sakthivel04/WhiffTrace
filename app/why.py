"""Which answers make one place likely? Each answer is left out in turn, to see how the belief near that place changes."""
import numpy as np
from .engine import exposure, p_smell

NEAR = 1.0                    # km around the place
SOME, STRONG = .1, .5         # change in log odds that counts as a little, and as strong


def shares(case, xy):
    """Belief within 1 km of a place: with every answer, and once more without each answer in turn."""
    near = np.hypot(*(case.grid - np.asarray(xy, float)).T) <= NEAR
    out = np.zeros(len(case.reports)); total = np.zeros(len(case.reports))
    for t in {r.t for r in case.reports}:
        ids = [i for i, r in enumerate(case.reports) if r.t == t]; rs = [case.reports[i] for i in ids]
        for wind, joint in zip(case.winds, case.joint):
            p = p_smell(exposure(case.grid, [r.x for r in rs], [r.y for r in rs], t, wind))
            for n, i in enumerate(ids):
                q = joint / (p[n] if case.reports[i].smell else 1 - p[n])      # takes this one answer out again
                out[i] += q[near].sum(); total[i] += q.sum()
    return float(case.post[near].sum()), out / total


def pulls(case, xy):
    """-2 to 2 for every answer: points away strongly, away a little, changes little, points here a little, strongly.
    Only these five steps leave the server, because exact values could help someone work out an exact location."""
    whole, without = shares(case, xy)
    odds = lambda p: np.log(np.clip(p, 1e-9, 1 - 1e-9) / (1 - np.clip(p, 1e-9, 1 - 1e-9)))
    d = odds(whole) - odds(without)
    return whole, (np.sign(d) * ((np.abs(d) >= SOME).astype(int) + (np.abs(d) >= STRONG))).astype(int).tolist()
