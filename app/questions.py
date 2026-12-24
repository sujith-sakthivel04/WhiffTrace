"""Try to prove the current lead wrong.

`Case.next_checks` asks "what would teach me the most?". This asks something sharper: draw a
fixed 2 km circle round the lead, then find the person whose yes/no best tells apart
"the source is inside" from "the source is outside". Both possible futures are worked out
BEFORE anyone answers. Method adapted from the challenge_check.py reference script.
"""
import numpy as np
from .engine import Case, Report, entropy, exposure, p_smell

RADIUS = 2.0


def inside(case, centre):
    return np.hypot(*(case.grid - centre).T) <= RADIUS


def challenge(case, cand, t, n=1, apart=1.5, centre=None):
    """Best questions for testing the lead. [] if there is nothing left to test."""
    cand = np.asarray(cand, float)
    centre = case.best() if centre is None else np.asarray(centre)
    near = inside(case, centre)
    m = float(case.post[near].sum())
    ok = np.ones(len(cand), bool)
    for r in case.reports:
        if t - r.t < 3600:
            ok &= np.hypot(cand[:, 0] - r.x, cand[:, 1] - r.y) >= .15
    ids = np.flatnonzero(ok)
    if not len(ids) or min(m, 1 - m) < 1e-6:
        return []
    keep = np.flatnonzero(case.post > 1e-9)          # skip places already ruled out
    yes = np.zeros(len(ids)); yes_near = np.zeros(len(ids)); nk = near[keep]
    for w, j in zip(case.winds, case.joint):
        a = np.einsum("csk,sk->cs", p_smell(exposure(case.grid[keep], cand[ids, 0], cand[ids, 1], t, w)), j[keep])
        yes += a.sum(1); yes_near += a[:, nk].sum(1)
    a, b = yes_near / m, (yes - yes_near) / (1 - m)
    gain = entropy(yes) - m * entropy(a) - (1 - m) * entropy(b)
    out = []
    for k in np.argsort(-gain, kind="stable"):
        p = cand[ids[k]]
        if all(np.hypot(*(p - q["xy"])) >= apart for q in out):
            out.append({"i": int(ids[k]), "xy": p, "gain": float(gain[k]), "p_yes": float(yes[k]),
                        "yes_if_near": float(a[k]), "yes_if_far": float(b[k]), "support": m,
                        "support_yes": float(yes_near[k] / yes[k]), "support_no": float((m - yes_near[k]) / (1 - yes[k]))})
        if len(out) == n:
            break
    return out


def look(case, centre, near):
    """What the map says in one possible future."""
    b = case.best()
    return {"best": b, "area": len(case.region()) * abs(case.grid[1, 0] - case.grid[0, 0]) ** 2, "cells": case.region(),
            "support": float(case.post[near].sum()), "moved": float(np.hypot(*(b - centre)))}


def futures(case, xy, t):
    """Before, if yes, if no - for one person, with the 2 km circle held still."""
    centre = case.best(); near = inside(case, centre)
    b, y, n = case, branch(case, xy, t, True), branch(case, xy, t, False)
    out = {k: look(c, centre, near) for k, c in (("before", b), ("yes", y), ("no", n))}
    p = float(case.forecast(np.array([xy]), t)[0])
    return {**out, "p_yes": p, "centre": centre, "posts": {"before": b.post, "yes": y.post, "no": n.post}}


def branch(case, xy, t, smell):
    """The case as it would be if this person said yes or no."""
    return Case(case.reports + [Report(float(xy[0]), float(xy[1]), t, smell)], case.wind, case.grid)
